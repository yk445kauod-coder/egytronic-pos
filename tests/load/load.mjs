// Load test: one Cairo business day with 3 tills working in parallel, 50 open tables
// (plus 10 free tables for transfers), 520 invoices, refunds, a replay of the first batch,
// and timings for sync and reports. Cross-checks SQL reports against the on-device summary.
// Run: node tests/load/load.mjs   (exit code 1 if any check fails)
import { randomBytes, randomUUID } from 'node:crypto';
import { makeEnv } from '../support/d1.js';
import { call, setupShop } from '../support/api.js';
import { makeInvoice, makeRefund, tab, DAY1 } from '../support/factory.js';
import { newDeviceCode } from '../../public/js/core/ids.js';
import { summarize, businessDate } from '../../public/js/core/invoice.js';

const INVOICES = Number(process.env.LOAD_INVOICES || 520);
const OPEN_TABLES = 50;
const FREE_TABLES = 10;
const TILLS = 3;
const BATCH = 100;
const DAY = '2026-12-05';
const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail }); };
const ms = (t0) => Math.round((performance.now() - t0) * 10) / 10;
const pct = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]; };

const env = makeEnv();
const { token } = await setupShop(env);

// Three tills, each with its own device code (codes must differ).
const codes = [];
while (codes.length < TILLS) {
  const c = newDeviceCode(randomBytes);
  if (!codes.includes(c)) codes.push(c);
}
const devices = codes.map((code, i) => ({ code, deviceId: `till-${i + 1}-${randomUUID().slice(0, 8)}`, seq: 0 }));

// 60 tables: 50 with an open tab, 10 free for transfers.
const tables = [];
for (let t = 1; t <= OPEN_TABLES + FREE_TABLES; t++) {
  tables.push({ entity: 'tables', id: `table-${t}`, name_en: `T${t}`, name_ar: `ط${t}`, updated_at: 5, device_id: 'server', deleted: 0 });
}
let r = await call(env, 'POST', '/api/sync', { token, body: { changes: tables, since: 0 } });
check('60 tables stored', r.body.results.length === tables.length && r.body.results.every((x) => x.status === 'applied'));
const tabsOpen = [];
for (let t = 1; t <= OPEN_TABLES; t++) tabsOpen.push(tab(`tab-${t}`, `table-${t}`, { updated_at: 10 + t, device_id: 'till-1' }));
r = await call(env, 'POST', '/api/sync', { token, body: { changes: tabsOpen, since: 0 } });
check('50 open tabs stored', r.body.results.every((x) => x.status === 'applied'));

// The day's invoices, all inside one Cairo business day (one minute apart, 10:00 to 18:40 Cairo).
const invoices = [];
for (let i = 0; i < INVOICES; i++) {
  const d = devices[i % TILLS];
  d.seq++;
  const at = DAY1 + 60_000 * i;
  const lines = [
    { product_id: `prod-${i % 40}`, name_ar: 'منتج', name_en: `Product ${i % 40}`, unit_price: 1500 + (i % 9) * 250, qty: 1 + (i % 4), tax_rate: 1400, discount: i % 11 === 0 ? { type: 'pct', value: 500 } : null },
    { product_id: `prod-${(i * 7) % 40}`, name_ar: 'منتج', name_en: `Product ${(i * 7) % 40}`, unit_price: 800 + (i % 5) * 100, qty: 1, tax_rate: 0 },
  ];
  invoices.push(makeInvoice({ deviceCode: d.code, seq: d.seq, id: `inv-${i}`, deviceId: d.deviceId, at, lines, cardShare: i % 3 === 0 ? 400 : 0 }));
}
check('all invoices fall on one business day', invoices.every((x) => businessDate(x.created_at) === DAY), 'Cairo business date');

// Refund every 25th invoice, one line each.
const refunds = [];
for (let i = 0; i < invoices.length; i += 25) {
  const inv = invoices[i];
  refunds.push(makeRefund({ invoice: inv, id: `rf-${i}`, items: [{ index: 0, qty: 1 }], at: inv.created_at + 300_000, deviceId: 'till-1' }));
}

// Tills push in parallel batches of 100 (several tills syncing at once).
const syncTimes = [];
let applied = 0;
const rejected = [];
const perDevice = devices.map((_, di) => invoices.filter((_, i) => i % TILLS === di));
const tStart = performance.now();
await Promise.all(perDevice.map(async (list) => {
  for (let off = 0; off < list.length; off += BATCH) {
    const slice = list.slice(off, off + BATCH);
    const t0 = performance.now();
    const res = await call(env, 'POST', '/api/sync', { token, body: { changes: slice, since: 0 } });
    syncTimes.push(ms(t0));
    if (res.status !== 200) { rejected.push({ status: res.status }); continue; }
    for (const x of res.body.results) {
      if (x.status === 'applied') applied++;
      else rejected.push(x);
    }
  }
}));
const invoiceWallMs = ms(tStart);
check('no invoice rejected', rejected.length === 0, JSON.stringify(rejected.slice(0, 3)));
check('every invoice sent was applied', applied === INVOICES, `${applied}/${INVOICES}`);

// Refunds in one batch, after the sales.
const tr = performance.now();
const rr = await call(env, 'POST', '/api/sync', { token, body: { changes: refunds, since: 0 } });
const refundMs = ms(tr);
check('refunds applied', rr.body.results.length === refunds.length && rr.body.results.every((x) => x.status === 'applied'), JSON.stringify(rr.body.results.filter((x) => x.status !== 'applied').slice(0, 3)));

// Table transfers: 10 open tabs move to the 10 free tables.
const tt = performance.now();
const moves = [];
for (let t = 1; t <= FREE_TABLES; t++) moves.push(tab(`tab-${t}`, `table-${OPEN_TABLES + t}`, { updated_at: 5000 + t, device_id: 'till-2' }));
const tm = await call(env, 'POST', '/api/sync', { token, body: { changes: moves, since: 0 } });
check('10 table transfers applied', tm.body.results.length === FREE_TABLES && tm.body.results.every((x) => x.status === 'applied'), JSON.stringify(tm.body.results.slice(0, 2)));
const transferMs = ms(tt);

// Replay the first batch: nothing new is stored.
const before = await env.DB.prepare("SELECT COUNT(*) AS n FROM records WHERE entity = 'invoices'").first('n');
const replay = await call(env, 'POST', '/api/sync', { token, body: { changes: invoices.slice(0, BATCH), since: 0 } });
const after = await env.DB.prepare("SELECT COUNT(*) AS n FROM records WHERE entity = 'invoices'").first('n');
check('replay stores nothing new', before === after && replay.body.results.every((x) => x.status === 'stale'), `${before}->${after}`);

// Numbers: no collisions, nothing lost.
const stored = await env.DB.prepare("SELECT COUNT(*) AS n, COUNT(DISTINCT json_extract(data, '$.number')) AS nums FROM records WHERE entity = 'invoices' AND deleted = 0").first();
check('invoice count matches', stored.n === INVOICES, `${stored.n}/${INVOICES}`);
check('no invoice number collides', stored.nums === INVOICES, `${stored.nums} distinct`);
const haveNums = new Set((await env.DB.prepare("SELECT json_extract(data, '$.number') AS n FROM records WHERE entity = 'invoices'").all()).results.map((x) => x.n));
check('every issued number is stored', invoices.every((x) => haveNums.has(x.number)));

// Reports: timed, then cross-checked against the on-device summary over the whole day.
const reportTimes = [];
let rep;
for (let k = 0; k < 5; k++) {
  const t0 = performance.now();
  rep = await call(env, 'GET', `/api/reports?from=${DAY}&to=${DAY}`, { token });
  reportTimes.push(ms(t0));
}
check('report returns 200', rep.status === 200);
check('report counts every invoice of the day', rep.body.totals.invoices === INVOICES, `${rep.body.totals.invoices}/${INVOICES}`);
const local = summarize(invoices, refunds, { from: DAY, to: DAY });
const keys = ['invoices', 'gross', 'refunds', 'net', 'tax', 'discount'];
check('report totals match on-device summary', keys.every((k) => rep.body.totals[k] === local.totals[k]), JSON.stringify({ sql: rep.body.totals, js: local.totals }));
check('report payment split matches', ['cash', 'card'].every((m) => {
  const a = rep.body.byPayment.find((p) => p.method === m);
  const b = local.byPayment.find((p) => p.method === m);
  return a && b && a.sales === b.sales && a.refunds === b.refunds;
}));
check('report item totals match', rep.body.byItem.length === local.byItem.length && rep.body.byItem.every((it) => {
  const l = local.byItem.find((x) => x.product_id === it.product_id);
  return l && l.qty === it.qty && l.amount === it.amount;
}));

// Sync pull with the full day stored.
const tp = performance.now();
const pull = await call(env, 'POST', '/api/sync', { token, body: { changes: [], since: 0 } });
const pullMs = ms(tp);
check('pull returns a page', pull.status === 200 && pull.body.changes.length > 0);

const totalRecords = await env.DB.prepare('SELECT COUNT(*) AS n FROM records').first('n');
const summary = {
  invoices: INVOICES,
  tills: TILLS,
  open_tables: OPEN_TABLES,
  refunds: refunds.length,
  records: totalRecords,
  sync_batches: syncTimes.length,
  sync_batch_ms_p50: pct(syncTimes, 50),
  sync_batch_ms_p95: pct(syncTimes, 95),
  sales_wall_ms: invoiceWallMs,
  refund_batch_ms: refundMs,
  transfer_batch_ms: transferMs,
  report_ms_p50: pct(reportTimes, 50),
  report_ms_max: Math.max(...reportTimes),
  pull_first_page_ms: pullMs,
  report_day_gross_piasters: rep.body.totals.gross,
  report_day_net_piasters: rep.body.totals.net,
};
const failed = checks.filter((c) => !c.ok);
console.log(JSON.stringify({ summary, checks, passed: checks.length - failed.length, failed: failed.length }, null, 2));
env.DB.close();
process.exit(failed.length ? 1 : 0);
