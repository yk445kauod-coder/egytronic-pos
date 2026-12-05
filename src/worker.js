// Egytronic POS API on a Cloudflare Worker with a D1 database.
// Every synced item is one row in `records` (entity, id, updated_at, device_id, deleted, server_seq, data).
// The newest copy wins (updated_at, then device id). The server re-checks every invoice and
// refund against its own lines, so a wrong total or an over-refund is refused.
// Every write bumps the server sequence inside the same D1 batch (one transaction), so a pull
// never skips a record that was committed earlier with a lower sequence number.
import { verifyInvoice, businessDate } from '../public/js/core/invoice.js';
import { hashPin, verifyPin, validPin, signToken, verifyToken } from '../public/js/core/auth.js';
import { PosError, refundQuote } from '../public/js/core/money.js';

const SESSION_SECONDS = 30 * 24 * 3600;
const MAX_BODY = 4 * 1024 * 1024;
const PUSH_LIMIT = 500;
const PULL_LIMIT = 500;
const BATCH = 50;
const BACKUP_CHUNK_CHARS = 200000;
const AUTO_BACKUPS_KEPT = 14;
const LOGIN_WINDOW_SEC = 900;
const LOGIN_MAX_FAILS = 5;
const ROLES = ['admin', 'cashier', 'waiter'];
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

// Who may write each entity through sync. staff is never written through sync.
const WRITE_RULE = {
  products: 'admin', categories: 'admin', tables: 'admin', settings: 'admin',
  tabs: 'any', tab_lines: 'any', invoices: 'any', refunds: 'any', shifts: 'any',
};

const UPSERT_SQL = `INSERT INTO records (entity, id, updated_at, device_id, deleted, server_seq, data)
  VALUES (?, ?, ?, ?, ?, (SELECT v FROM meta WHERE k = 'seq'), ?)
  ON CONFLICT(entity, id) DO UPDATE SET
    updated_at = excluded.updated_at, device_id = excluded.device_id, deleted = excluded.deleted,
    server_seq = excluded.server_seq, data = excluded.data
  WHERE excluded.updated_at > records.updated_at
     OR (excluded.updated_at = records.updated_at AND excluded.device_id > records.device_id)`;

const nowMs = () => Date.now();
const nowSec = () => Math.floor(Date.now() / 1000);

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  });
}
const fail = (status, error) => json({ error }, status);

async function readJson(request) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAX_BODY) throw new PosError('body_too_large');
  const text = await request.text();
  if (text.length > MAX_BODY) throw new PosError('body_too_large');
  try {
    return JSON.parse(text || '{}');
  } catch {
    throw new PosError('bad_json');
  }
}

// Two statements for one record: bump the sequence, then upsert with the new sequence.
// They run in one batch so the bump and the write commit together.
function seqUpsert(env, rec) {
  const norm = { ...rec, deleted: rec.deleted ? 1 : 0 };
  return [
    env.DB.prepare("UPDATE meta SET v = v + 1 WHERE k = 'seq'"),
    env.DB.prepare(UPSERT_SQL).bind(norm.entity, norm.id, norm.updated_at, norm.device_id, norm.deleted, JSON.stringify(norm)),
  ];
}

async function writeRecord(env, rec) {
  const res = await env.DB.batch(seqUpsert(env, rec));
  return res[1].meta.changes > 0;
}

async function getRecord(env, entity, id) {
  const row = await env.DB.prepare('SELECT data FROM records WHERE entity = ? AND id = ?').bind(entity, id).first();
  return row ? JSON.parse(row.data) : null;
}

function publicStaff(s) {
  return { id: s.id, name: s.name, role: s.role, active: s.active ? 1 : 0, updated_at: s.updated_at };
}

async function currentStaff(env, request) {
  const m = /^Bearer (.+)$/.exec(request.headers.get('authorization') || '');
  if (!m) return null;
  const payload = await verifyToken(m[1], env.SESSION_SECRET, nowSec());
  if (!payload) return null;
  const s = await getRecord(env, 'staff', payload.sid);
  if (!s || s.deleted || !s.active) return null;
  return { id: s.id, name: s.name, role: s.role };
}

// Checks one incoming record. Returns null when it may be stored, or a reason code.
async function checkChange(env, rec, actor) {
  if (!rec || typeof rec !== 'object') return 'bad_record';
  if (typeof rec.id !== 'string' || rec.id.length < 1 || rec.id.length > 80) return 'bad_id';
  if (typeof rec.device_id !== 'string' || rec.device_id.length < 1 || rec.device_id.length > 80) return 'bad_device';
  if (!Number.isSafeInteger(rec.updated_at) || rec.updated_at <= 0) return 'bad_stamp';
  if (![0, 1, false, true, undefined].includes(rec.deleted)) return 'bad_deleted';
  const rule = WRITE_RULE[rec.entity];
  if (!rule) return 'not_syncable';
  if (rule === 'admin' && actor.role !== 'admin') return 'forbidden';
  if (rec.entity === 'invoices') {
    try {
      verifyInvoice(rec);
    } catch (e) {
      return e instanceof PosError ? e.code : 'bad_invoice';
    }
    const clash = await env.DB.prepare("SELECT id FROM records WHERE entity = 'invoices' AND json_extract(data, '$.number') = ? AND id <> ? LIMIT 1")
      .bind(rec.number, rec.id).first();
    if (clash) return 'number_conflict';
  }
  if (rec.entity === 'refunds') {
    if (!Number.isSafeInteger(rec.created_at) || !Array.isArray(rec.items) || rec.items.length === 0) return 'bad_refund';
    if (rec.business_date !== businessDate(rec.created_at)) return 'bad_business_date';
    const inv = await getRecord(env, 'invoices', rec.invoice_id);
    if (!inv || inv.deleted) return 'unknown_invoice';
    if (inv.status !== 'paid') return 'invoice_not_paid';
    const others = await env.DB.prepare("SELECT data FROM records WHERE entity = 'refunds' AND deleted = 0 AND json_extract(data, '$.invoice_id') = ? AND id <> ?")
      .bind(rec.invoice_id, rec.id).all();
    const prior = others.results.flatMap((r) => JSON.parse(r.data).items || []);
    try {
      const q = refundQuote(inv.lines, prior, rec.items.map((i) => ({ index: i.index, qty: i.qty })));
      if (q.amount !== rec.amount || q.items.length !== rec.items.length) return 'refund_mismatch';
      for (let k = 0; k < q.items.length; k++) if (q.items[k].amount !== rec.items[k].amount) return 'refund_mismatch';
    } catch (e) {
      return e instanceof PosError ? e.code : 'bad_refund';
    }
  }
  return null;
}

// Applies incoming records. Each one is kept only if it is newer than the copy on the server.
// Returns one result per record: applied, stale (server has a newer copy) or rejected (with reason).
async function applyChanges(env, changes, actor) {
  const results = new Array(changes.length);
  const todo = [];
  for (let i = 0; i < changes.length; i++) {
    const rec = changes[i];
    const reason = await checkChange(env, rec, actor);
    if (reason) results[i] = { entity: rec?.entity ?? null, id: rec?.id ?? null, status: 'rejected', reason };
    else todo.push({ rec, i });
  }
  for (let off = 0; off < todo.length; off += BATCH) {
    const slice = todo.slice(off, off + BATCH);
    try {
      const res = await env.DB.batch(slice.flatMap(({ rec }) => seqUpsert(env, rec)));
      slice.forEach(({ rec, i }, j) => {
        results[i] = { entity: rec.entity, id: rec.id, status: res[2 * j + 1].meta.changes > 0 ? 'applied' : 'stale' };
      });
    } catch {
      // The batch rolled back as a whole (for example a number clash). Retry one by one.
      for (const { rec, i } of slice) {
        try {
          const res = await env.DB.batch(seqUpsert(env, rec));
          results[i] = { entity: rec.entity, id: rec.id, status: res[1].meta.changes > 0 ? 'applied' : 'stale' };
        } catch {
          results[i] = { entity: rec.entity, id: rec.id, status: 'rejected', reason: 'conflict' };
        }
      }
    }
  }
  const writtenRefunds = todo.filter(({ rec, i }) => rec.entity === 'refunds' && results[i].status === 'applied');
  if (writtenRefunds.length) {
    const dropped = await settleRefunds(env, new Set(writtenRefunds.map(({ rec }) => rec.invoice_id)));
    for (const r of results) {
      if (dropped.has(`${r.entity}/${r.id}`)) {
        r.status = 'rejected';
        r.reason = 'over_refund';
      }
    }
  }
  return results;
}

// Two refunds for one invoice can pass their checks at the same time and both be written.
// After writing, re-add the refunds of each affected invoice in order (oldest first). A refund
// that would push the invoice over its lines is replaced by a tombstone with a newer stamp,
// so every device pulls the same outcome.
async function settleRefunds(env, invoiceIds) {
  const dropped = new Set();
  for (const invoiceId of invoiceIds) {
    const inv = await getRecord(env, 'invoices', invoiceId);
    if (!inv) continue;
    const rows = await env.DB.prepare("SELECT data FROM records WHERE entity = 'refunds' AND deleted = 0 AND json_extract(data, '$.invoice_id') = ?")
      .bind(invoiceId).all();
    const list = rows.results.map((r) => JSON.parse(r.data))
      .sort((a, b) => (a.updated_at !== b.updated_at ? a.updated_at - b.updated_at : (a.id < b.id ? -1 : 1)));
    const kept = [];
    for (const rf of list) {
      try {
        refundQuote(inv.lines, kept.flatMap((k) => k.items), rf.items.map((i) => ({ index: i.index, qty: i.qty })));
        kept.push(rf);
      } catch {
        dropped.add(`refunds/${rf.id}`);
        await writeRecord(env, { ...rf, deleted: 1, updated_at: rf.updated_at + 1, device_id: 'server' });
      }
    }
  }
  return dropped;
}

async function pullChanges(env, since) {
  const rows = await env.DB.prepare('SELECT data, server_seq FROM records WHERE server_seq > ? ORDER BY server_seq LIMIT ?')
    .bind(since, PULL_LIMIT + 1).all();
  const more = rows.results.length > PULL_LIMIT;
  const out = rows.results.slice(0, PULL_LIMIT).map((r) => {
    const rec = JSON.parse(r.data);
    const base = rec.entity === 'staff' ? publicStaff(rec) : rec;
    return { ...base, entity: rec.entity, deleted: rec.deleted ? 1 : 0, _seq: r.server_seq };
  });
  const cursor = out.length ? out[out.length - 1]._seq : since;
  return { changes: out, cursor, more };
}

async function handleSync(env, request, actor) {
  const body = await readJson(request);
  const changes = Array.isArray(body.changes) ? body.changes : [];
  if (changes.length > PUSH_LIMIT) return fail(413, 'too_many_changes');
  const since = Number.isSafeInteger(body.since) && body.since >= 0 ? body.since : 0;
  const results = await applyChanges(env, changes, actor);
  const pulled = await pullChanges(env, since);
  return json({ results, ...pulled });
}

async function handleReports(env, url) {
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  if (!from || !to || !DAY_RE.test(from) || !DAY_RE.test(to) || from > to) return fail(400, 'bad_range');
  const db = env.DB;
  const [byDayInv, byDayRef, byItemSales, byItemRef, payIn, payRef] = await Promise.all([
    db.prepare(`SELECT json_extract(data, '$.business_date') AS day, COUNT(*) AS invoices, SUM(json_extract(data, '$.total')) AS gross,
      SUM(json_extract(data, '$.tax')) AS tax, SUM(json_extract(data, '$.discount_total')) AS discount
      FROM records WHERE entity = 'invoices' AND deleted = 0 AND json_extract(data, '$.status') = 'paid'
      AND json_extract(data, '$.business_date') BETWEEN ? AND ? GROUP BY day`).bind(from, to).all(),
    db.prepare(`SELECT json_extract(data, '$.business_date') AS day, SUM(json_extract(data, '$.amount')) AS amount
      FROM records WHERE entity = 'refunds' AND deleted = 0 AND json_extract(data, '$.business_date') BETWEEN ? AND ? GROUP BY day`).bind(from, to).all(),
    db.prepare(`SELECT json_extract(l.value, '$.product_id') AS pid, MAX(json_extract(l.value, '$.name_en')) AS name_en,
      MAX(json_extract(l.value, '$.name_ar')) AS name_ar, SUM(json_extract(l.value, '$.qty')) AS qty, SUM(json_extract(l.value, '$.total')) AS amount
      FROM records r, json_each(r.data, '$.lines') l WHERE r.entity = 'invoices' AND r.deleted = 0 AND json_extract(r.data, '$.status') = 'paid'
      AND json_extract(r.data, '$.business_date') BETWEEN ? AND ? GROUP BY pid`).bind(from, to).all(),
    db.prepare(`SELECT json_extract(l.value, '$.product_id') AS pid, MAX(json_extract(l.value, '$.name_en')) AS name_en,
      MAX(json_extract(l.value, '$.name_ar')) AS name_ar, SUM(json_extract(l.value, '$.qty')) AS qty, SUM(json_extract(l.value, '$.amount')) AS amount
      FROM records r, json_each(r.data, '$.items') l WHERE r.entity = 'refunds' AND r.deleted = 0
      AND json_extract(r.data, '$.business_date') BETWEEN ? AND ? GROUP BY pid`).bind(from, to).all(),
    db.prepare(`SELECT json_extract(p.value, '$.method') AS method, SUM(json_extract(p.value, '$.amount')) AS amount
      FROM records r, json_each(r.data, '$.payments') p WHERE r.entity = 'invoices' AND r.deleted = 0 AND json_extract(r.data, '$.status') = 'paid'
      AND json_extract(r.data, '$.business_date') BETWEEN ? AND ? GROUP BY method`).bind(from, to).all(),
    db.prepare(`SELECT json_extract(data, '$.method') AS method, SUM(json_extract(data, '$.amount')) AS amount
      FROM records WHERE entity = 'refunds' AND deleted = 0 AND json_extract(data, '$.business_date') BETWEEN ? AND ? GROUP BY method`).bind(from, to).all(),
  ]);
  const days = new Map();
  const dayRow = (d) => {
    if (!days.has(d)) days.set(d, { day: d, invoices: 0, gross: 0, tax: 0, discount: 0, refunds: 0 });
    return days.get(d);
  };
  for (const r of byDayInv.results) Object.assign(dayRow(r.day), { invoices: r.invoices, gross: r.gross || 0, tax: r.tax || 0, discount: r.discount || 0 });
  for (const r of byDayRef.results) dayRow(r.day).refunds = r.amount || 0;
  const byDay = [...days.values()].map((d) => ({ ...d, net: d.gross - d.refunds })).sort((a, b) => (a.day < b.day ? -1 : 1));
  const items = new Map();
  for (const r of byItemSales.results) items.set(r.pid, { product_id: r.pid, name_en: r.name_en, name_ar: r.name_ar, qty: r.qty || 0, amount: r.amount || 0 });
  for (const r of byItemRef.results) {
    if (!items.has(r.pid)) items.set(r.pid, { product_id: r.pid, name_en: r.name_en, name_ar: r.name_ar, qty: 0, amount: 0 });
    const it = items.get(r.pid);
    it.qty -= r.qty || 0;
    it.amount -= r.amount || 0;
  }
  const payment = { cash: { sales: 0, refunds: 0 }, card: { sales: 0, refunds: 0 } };
  for (const r of payIn.results) if (payment[r.method]) payment[r.method].sales = r.amount || 0;
  for (const r of payRef.results) if (payment[r.method]) payment[r.method].refunds = r.amount || 0;
  const totals = byDay.reduce((t, d) => ({
    invoices: t.invoices + d.invoices, gross: t.gross + d.gross, refunds: t.refunds + d.refunds,
    net: t.net + d.net, tax: t.tax + d.tax, discount: t.discount + d.discount,
  }), { invoices: 0, gross: 0, refunds: 0, net: 0, tax: 0, discount: 0 });
  return json({
    from, to, byDay, totals,
    byItem: [...items.values()].sort((a, b) => b.amount - a.amount),
    byPayment: Object.entries(payment).map(([method, v]) => ({ method, sales: v.sales, refunds: v.refunds, net: v.sales - v.refunds })),
  });
}

async function audit(env, staffId, action, detail) {
  await env.DB.prepare('INSERT INTO audit (at, staff_id, action, detail) VALUES (?, ?, ?, ?)')
    .bind(nowMs(), staffId || null, action, JSON.stringify(detail || {})).run();
}

async function createBackup(env, kind) {
  const id = crypto.randomUUID();
  const created = nowMs();
  let parts = [];
  let len = 0;
  let idx = 0;
  let records = 0;
  let bytes = 0;
  const flush = async () => {
    if (parts.length === 0) return;
    const text = `[${parts.join(',')}]`;
    await env.DB.prepare('INSERT INTO backup_chunks (backup_id, idx, data) VALUES (?, ?, ?)').bind(id, idx, text).run();
    idx++;
    bytes += text.length;
    parts = [];
    len = 0;
  };
  let cEntity = '';
  let cId = '';
  for (;;) {
    const rows = await env.DB.prepare('SELECT entity, id, data FROM records WHERE (entity, id) > (?, ?) ORDER BY entity, id LIMIT 500')
      .bind(cEntity, cId).all();
    if (rows.results.length === 0) break;
    for (const r of rows.results) {
      parts.push(r.data);
      len += r.data.length;
      records++;
      if (len >= BACKUP_CHUNK_CHARS) await flush();
    }
    const last = rows.results[rows.results.length - 1];
    cEntity = last.entity;
    cId = last.id;
  }
  await flush();
  await env.DB.prepare('INSERT INTO backups (id, created_at, kind, chunks, records, bytes) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, created, kind, idx, records, bytes).run();
  if (kind === 'auto') {
    const old = await env.DB.prepare("SELECT id FROM backups WHERE kind = 'auto' ORDER BY created_at DESC LIMIT -1 OFFSET ?")
      .bind(AUTO_BACKUPS_KEPT).all();
    for (const o of old.results) {
      await env.DB.batch([
        env.DB.prepare('DELETE FROM backup_chunks WHERE backup_id = ?').bind(o.id),
        env.DB.prepare('DELETE FROM backups WHERE id = ?').bind(o.id),
      ]);
    }
  }
  return { id, created_at: created, kind, chunks: idx, records, bytes };
}

async function restoreBackup(env, id, actor) {
  const meta = await env.DB.prepare('SELECT id FROM backups WHERE id = ?').bind(id).first();
  if (!meta) return fail(404, 'not_found');
  const chunks = await env.DB.prepare('SELECT data FROM backup_chunks WHERE backup_id = ? ORDER BY idx').bind(id).all();
  let records;
  try {
    records = chunks.results.flatMap((c) => JSON.parse(c.data));
  } catch {
    return fail(422, 'bad_backup');
  }
  for (const r of records) {
    if (!r || typeof r.entity !== 'string' || typeof r.id !== 'string' || !Number.isSafeInteger(r.updated_at)) return fail(422, 'bad_backup');
  }
  await createBackup(env, 'pre-restore');
  await env.DB.prepare('DELETE FROM records').run();
  for (let off = 0; off < records.length; off += BATCH) {
    const slice = records.slice(off, off + BATCH);
    await env.DB.batch(slice.flatMap((r) => seqUpsert(env, { ...r, device_id: r.device_id || 'restore' })));
  }
  await audit(env, actor.id, 'restore', { backup: id, records: records.length });
  return json({ ok: true, restored: records.length });
}

async function handleAdmin(env, request, url, actor) {
  if (actor.role !== 'admin') return fail(403, 'forbidden');
  const path = url.pathname;
  if (path === '/api/admin/staff' && request.method === 'POST') {
    const b = await readJson(request);
    if (typeof b.name !== 'string' || !b.name.trim() || b.name.length > 60) return fail(400, 'bad_name');
    if (!ROLES.includes(b.role)) return fail(400, 'bad_role');
    if (!validPin(b.pin)) return fail(400, 'bad_pin');
    const id = crypto.randomUUID();
    const rec = { entity: 'staff', id, name: b.name.trim(), role: b.role, active: 1, pin_hash: await hashPin(b.pin), updated_at: nowMs(), device_id: 'server', deleted: 0 };
    await writeRecord(env, rec);
    await audit(env, actor.id, 'staff_add', { id, role: b.role });
    return json({ id, name: rec.name, role: rec.role });
  }
  const m = /^\/api\/admin\/staff\/([\w-]{1,80})$/.exec(path);
  if (m && request.method === 'PATCH') {
    const b = await readJson(request);
    const cur = await getRecord(env, 'staff', m[1]);
    if (!cur || cur.deleted) return fail(404, 'not_found');
    const next = { ...cur, updated_at: nowMs(), device_id: 'server' };
    if (b.name !== undefined) {
      if (typeof b.name !== 'string' || !b.name.trim() || b.name.length > 60) return fail(400, 'bad_name');
      next.name = b.name.trim();
    }
    if (b.role !== undefined) {
      if (!ROLES.includes(b.role)) return fail(400, 'bad_role');
      next.role = b.role;
    }
    if (b.active !== undefined) next.active = b.active ? 1 : 0;
    if (b.pin !== undefined) {
      if (!validPin(b.pin)) return fail(400, 'bad_pin');
      next.pin_hash = await hashPin(b.pin);
    }
    const wasAdmin = cur.role === 'admin' && cur.active;
    const stillAdmin = next.role === 'admin' && next.active;
    if (wasAdmin && !stillAdmin) {
      const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM records WHERE entity = 'staff' AND deleted = 0 AND json_extract(data, '$.active') = 1 AND json_extract(data, '$.role') = 'admin'").first('n');
      if (n <= 1) return fail(409, 'last_admin');
    }
    await writeRecord(env, next);
    await audit(env, actor.id, 'staff_update', { id: m[1] });
    return json({ ok: true });
  }
  if (path === '/api/admin/backups' && request.method === 'POST') {
    const b = await createBackup(env, 'manual');
    await audit(env, actor.id, 'backup_manual', { id: b.id, records: b.records });
    return json(b);
  }
  if (path === '/api/admin/backups' && request.method === 'GET') {
    const rows = await env.DB.prepare('SELECT id, created_at, kind, chunks, records, bytes FROM backups ORDER BY created_at DESC LIMIT 30').all();
    return json({ backups: rows.results });
  }
  const dl = /^\/api\/admin\/backups\/([\w-]{1,80})$/.exec(path);
  if (dl && request.method === 'GET') {
    const meta = await env.DB.prepare('SELECT id, created_at FROM backups WHERE id = ?').bind(dl[1]).first();
    if (!meta) return fail(404, 'not_found');
    const chunks = await env.DB.prepare('SELECT data FROM backup_chunks WHERE backup_id = ? ORDER BY idx').bind(dl[1]).all();
    const inner = chunks.results.map((c) => c.data.slice(1, -1)).filter((s) => s.length).join(',');
    const body = `{"format":"egytronic-backup","version":1,"created_at":${meta.created_at},"records":[${inner}]}`;
    const day = new Date(meta.created_at).toISOString().slice(0, 10);
    return new Response(body, { headers: { 'content-type': 'application/json', 'content-disposition': `attachment; filename="egytronic-backup-${day}.json"`, 'cache-control': 'no-store' } });
  }
  const rs = /^\/api\/admin\/backups\/([\w-]{1,80})\/restore$/.exec(path);
  if (rs && request.method === 'POST') {
    const b = await readJson(request);
    if (b.confirm !== 'RESTORE') return fail(400, 'confirm_required');
    return restoreBackup(env, rs[1], actor);
  }
  return fail(404, 'not_found');
}

async function handleApi(request, env, url) {
  const path = url.pathname;
  const method = request.method;
  if (path === '/api/status' && method === 'GET') {
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM records WHERE entity = 'staff' AND deleted = 0").first('n');
    return json({ setup_needed: n === 0, app: 'egytronic-pos', version: 2 });
  }
  if (path === '/api/setup' && method === 'POST') {
    const b = await readJson(request);
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM records WHERE entity = 'staff' AND deleted = 0").first('n');
    if (n > 0) return fail(409, 'already_set_up');
    if (typeof b.name !== 'string' || !b.name.trim() || b.name.length > 60) return fail(400, 'bad_name');
    if (!validPin(b.pin)) return fail(400, 'bad_pin');
    const id = crypto.randomUUID();
    await writeRecord(env, { entity: 'staff', id, name: b.name.trim(), role: 'admin', active: 1, pin_hash: await hashPin(b.pin), updated_at: nowMs(), device_id: 'server', deleted: 0 });
    await writeRecord(env, { entity: 'settings', id: 'shop', name_ar: '', name_en: 'Egytronic', tax_inclusive: true, updated_at: nowMs(), device_id: 'server', deleted: 0 });
    return json({ ok: true, id });
  }
  if (path === '/api/staff-list' && method === 'GET') {
    const rows = await env.DB.prepare("SELECT data FROM records WHERE entity = 'staff' AND deleted = 0 ORDER BY json_extract(data, '$.name')").all();
    return json({ staff: rows.results.map((r) => publicStaff(JSON.parse(r.data))).filter((s) => s.active) });
  }
  if (path === '/api/login' && method === 'POST') {
    const b = await readJson(request);
    const s = typeof b.staff_id === 'string' ? await getRecord(env, 'staff', b.staff_id) : null;
    if (!s || s.deleted || !s.active) return fail(401, 'bad_login');
    const since = nowMs() - LOGIN_WINDOW_SEC * 1000;
    const fails = await env.DB.prepare("SELECT COUNT(*) AS n FROM audit WHERE action = 'login_fail' AND staff_id = ? AND at > ?").bind(s.id, since).first('n');
    if (fails >= LOGIN_MAX_FAILS) return fail(429, 'too_many_attempts');
    if (typeof b.pin !== 'string' || !(await verifyPin(b.pin, s.pin_hash))) {
      await audit(env, s.id, 'login_fail', {});
      return fail(401, 'bad_login');
    }
    const exp = nowSec() + SESSION_SECONDS;
    const token = await signToken({ sid: s.id, exp }, env.SESSION_SECRET);
    return json({ token, expires_at: exp * 1000, staff: publicStaff(s) });
  }
  const actor = await currentStaff(env, request);
  if (!actor) return fail(401, 'login_required');
  if (path === '/api/me' && method === 'GET') return json({ staff: actor });
  if (path === '/api/sync' && method === 'POST') return handleSync(env, request, actor);
  if (path === '/api/reports' && method === 'GET') {
    if (actor.role !== 'admin') return fail(403, 'forbidden');
    return handleReports(env, url);
  }
  if (path.startsWith('/api/admin/')) return handleAdmin(env, request, url, actor);
  return fail(404, 'not_found');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) {
      if (env.ASSETS) return env.ASSETS.fetch(request);
      return new Response('Not found', { status: 404 });
    }
    try {
      return await handleApi(request, env, url);
    } catch (e) {
      if (e instanceof PosError) return fail(400, e.code);
      console.error('request failed', url.pathname, e && e.name);
      return fail(500, 'server_error');
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(createBackup(env, 'auto').then((b) => console.log('auto backup', b.records, 'records')));
  },
};

export { createBackup, restoreBackup };
