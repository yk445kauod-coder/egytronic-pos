import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../src/worker.js';
import { makeEnv } from '../support/d1.js';
import { call, login, setupShop } from '../support/api.js';
import { makeInvoice, makeRefund, tab, DAY1 } from '../support/factory.js';
import { summarize } from '../../public/js/core/invoice.js';

const sync = (env, token, changes, since = 0) => call(env, 'POST', '/api/sync', { token, body: { changes, since } });
const rowCount = (env, sql) => env.DB.prepare(sql).first('n');

async function addStaff(env, token, { name, role, pin }) {
  const r = await call(env, 'POST', '/api/admin/staff', { token, body: { name, role, pin } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.id;
}

test('setup runs once, staff list never shows PIN hashes', async () => {
  const env = makeEnv();
  assert.equal((await call(env, 'GET', '/api/status')).body.setup_needed, true);
  const { admin, token } = await setupShop(env, { name: 'Owner', pin: '1234' });
  assert.equal(admin.role, 'admin');
  assert.equal((await call(env, 'GET', '/api/status')).body.setup_needed, false);
  assert.equal((await call(env, 'POST', '/api/setup', { body: { name: 'Again', pin: '9999' } })).status, 409);
  const list = await call(env, 'GET', '/api/staff-list');
  assert.doesNotMatch(JSON.stringify(list.body), /pin_hash|pbkdf2/);
  const me = await call(env, 'GET', '/api/me', { token });
  assert.equal(me.body.staff.role, 'admin');
  assert.equal((await call(env, 'GET', '/api/me')).status, 401);
  env.DB.close();
});

test('wrong PINs: 5 failures in 15 minutes block even the right PIN', async () => {
  const env = makeEnv();
  const { admin } = await setupShop(env, { pin: '1234' });
  for (let i = 0; i < 5; i++) {
    assert.equal((await call(env, 'POST', '/api/login', { body: { staff_id: admin.id, pin: '0000' } })).status, 401);
  }
  const blocked = await call(env, 'POST', '/api/login', { body: { staff_id: admin.id, pin: '1234' } });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.error, 'too_many_attempts');
  env.DB.close();
});

test('cashiers cannot change settings, products or reports, but can sell', async () => {
  const env = makeEnv();
  const { token: adminToken } = await setupShop(env);
  const cashierId = await addStaff(env, adminToken, { name: 'Sara', role: 'cashier', pin: '2222' });
  const cashier = await login(env, cashierId, '2222');
  const r = await sync(env, cashier, [
    { entity: 'products', id: 'p1', name_en: 'X', unit_price: 100, updated_at: 5, device_id: 'pos', deleted: 0 },
    { entity: 'settings', id: 'shop', tax_inclusive: false, updated_at: 5, device_id: 'pos', deleted: 0 },
    tab('t-1', 'table-1', { updated_at: 5 }),
  ]);
  assert.deepEqual(r.body.results.map((x) => x.status), ['rejected', 'rejected', 'applied']);
  assert.equal(r.body.results[0].reason, 'forbidden');
  assert.equal((await call(env, 'GET', '/api/reports?from=2026-12-05&to=2026-12-05', { token: cashier })).status, 403);
  assert.equal((await call(env, 'POST', '/api/admin/staff', { token: cashier, body: { name: 'Bad', role: 'admin', pin: '1111' } })).status, 403);
  assert.equal((await call(env, 'POST', '/api/admin/backups', { token: cashier })).status, 403);
  assert.equal(await rowCount(env, "SELECT COUNT(*) AS n FROM records WHERE entity = 'staff' AND id = 'nobody'"), 0);
  env.DB.close();
});

test('a tampered invoice is refused, a valid one is kept', async () => {
  const env = makeEnv();
  const { token } = await setupShop(env);
  const good = makeInvoice({ deviceCode: 'ABCD', seq: 1, id: 'inv-1' });
  const bad = { ...makeInvoice({ deviceCode: 'ABCD', seq: 2, id: 'inv-2' }), total: 1 };
  const badPay = { ...makeInvoice({ deviceCode: 'ABCD', seq: 3, id: 'inv-3' }), payments: [{ method: 'cash', amount: 1 }] };
  const wrongDevice = makeInvoice({ deviceCode: 'WXYZ', seq: 4, id: 'inv-4' });
  wrongDevice.number = 'ABCD-000004';
  const r = await sync(env, token, [good, bad, badPay, wrongDevice]);
  assert.deepEqual(r.body.results.map((x) => x.status), ['applied', 'rejected', 'rejected', 'rejected']);
  assert.equal(r.body.results[1].reason, 'total_mismatch');
  assert.equal(r.body.results[2].reason, 'payment_mismatch');
  assert.equal(r.body.results[3].reason, 'number_device_mismatch');
  assert.equal(await rowCount(env, "SELECT COUNT(*) AS n FROM records WHERE entity = 'invoices'"), 1);
  env.DB.close();
});

test('two invoices with the same number never both get stored, also when sent at the same time', async () => {
  const env = makeEnv();
  const { token } = await setupShop(env);
  const a = makeInvoice({ deviceCode: 'ABCD', seq: 7, id: 'inv-a', deviceId: 'dev-a' });
  const b = makeInvoice({ deviceCode: 'ABCD', seq: 7, id: 'inv-b', deviceId: 'dev-b' });
  const [r1, r2] = await Promise.all([sync(env, token, [a]), sync(env, token, [b])]);
  const statuses = [r1.body.results[0], r2.body.results[0]].map((x) => x.status).sort();
  assert.deepEqual(statuses, ['applied', 'rejected']);
  const stored = await rowCount(env, "SELECT COUNT(*) AS n FROM records WHERE entity = 'invoices' AND json_extract(data, '$.number') = 'ABCD-000007'");
  assert.equal(stored, 1);
  env.DB.close();
});

test('the same record: newer wins, older is stale, equal time goes to the larger device id', async () => {
  const env = makeEnv();
  const { token } = await setupShop(env);
  const r1 = await sync(env, token, [tab('t-9', 'table-1', { updated_at: 100, device_id: 'a' })]);
  assert.equal(r1.body.results[0].status, 'applied');
  assert.equal((await sync(env, token, [tab('t-9', 'table-2', { updated_at: 50, device_id: 'z' })])).body.results[0].status, 'stale');
  assert.equal((await sync(env, token, [tab('t-9', 'table-3', { updated_at: 100, device_id: 'a' })])).body.results[0].status, 'stale');
  assert.equal((await sync(env, token, [tab('t-9', 'table-4', { updated_at: 100, device_id: 'b' })])).body.results[0].status, 'applied');
  const row = await env.DB.prepare("SELECT data FROM records WHERE entity = 'tabs' AND id = 't-9'").first();
  assert.equal(JSON.parse(row.data).table_id, 'table-4');
  env.DB.close();
});

test('pull with a cursor returns each change once, across pages', async () => {
  const env = makeEnv();
  const { token } = await setupShop(env);
  const first = [];
  for (let i = 0; i < 500; i++) first.push(tab(`bulk-${i}`, `table-${i % 50}`, { updated_at: 10 + i }));
  assert.equal((await sync(env, token, first)).body.results.every((x) => x.status === 'applied'), true);
  assert.equal((await sync(env, token, [tab('bulk-500', 'table-1', { updated_at: 999 })])).body.results[0].status, 'applied');
  const seen = [];
  let since = 0;
  let pages = 0;
  for (;;) {
    const r = await call(env, 'POST', '/api/sync', { token, body: { changes: [], since } });
    seen.push(...r.body.changes.map((c) => c._seq));
    since = r.body.cursor;
    pages++;
    if (!r.body.more) break;
  }
  const total = await rowCount(env, 'SELECT COUNT(*) AS n FROM records');
  assert.equal(seen.length, total);
  assert.equal(new Set(seen).size, total, 'no change is delivered twice');
  assert.ok(pages >= 2);
  const after = await call(env, 'POST', '/api/sync', { token, body: { changes: [], since } });
  assert.equal(after.body.changes.length, 0);
  await sync(env, token, [tab('late-1', 'table-2', { updated_at: 2000 })]);
  const late = await call(env, 'POST', '/api/sync', { token, body: { changes: [], since } });
  assert.deepEqual(late.body.changes.map((c) => c.id), ['late-1']);
  env.DB.close();
});

test('more than 500 changes in one push is refused', async () => {
  const env = makeEnv();
  const { token } = await setupShop(env);
  const many = Array.from({ length: 501 }, (_, i) => tab(`x-${i}`, 'table-1', { updated_at: i + 1 }));
  assert.equal((await sync(env, token, many)).status, 413);
  env.DB.close();
});

test('refunds: valid applied, wrong amount, over-refund, voided invoice and wrong day are refused', async () => {
  const env = makeEnv();
  const { token } = await setupShop(env);
  const inv = makeInvoice({ deviceCode: 'ABCD', seq: 1, id: 'inv-r1', cardShare: 0,
    lines: [{ product_id: 'p-a', name_ar: 'أ', name_en: 'A', unit_price: 3000, qty: 3, tax_rate: 1400 }] });
  const voided = makeInvoice({ deviceCode: 'ABCD', seq: 2, id: 'inv-v', status: 'voided' });
  assert.deepEqual((await sync(env, token, [inv, voided])).body.results.map((x) => x.status), ['applied', 'applied']);

  const good = makeRefund({ invoice: inv, id: 'rf-1', items: [{ index: 0, qty: 1 }] });
  assert.equal((await sync(env, token, [good])).body.results[0].status, 'applied');

  const wrongAmount = { ...makeRefund({ invoice: inv, id: 'rf-2', items: [{ index: 0, qty: 1 }], prior: [good] }), amount: 1 };
  const wrongItems = wrongAmount;
  assert.equal((await sync(env, token, [wrongItems])).body.results[0].reason, 'refund_mismatch');

  const overBase = makeRefund({ invoice: inv, id: 'rf-3', items: [{ index: 0, qty: 1 }], prior: [good] });
  const over = { ...overBase, items: [{ ...overBase.items[0], qty: 3 }] };
  assert.equal((await sync(env, token, [over])).body.results[0].reason, 'over_refund');

  const onVoided = makeRefund({ invoice: voided, id: 'rf-4', items: [{ index: 0, qty: 1 }] });
  assert.equal((await sync(env, token, [{ ...onVoided, invoice_id: 'inv-v' }])).body.results[0].reason, 'invoice_not_paid');

  const unknown = makeRefund({ invoice: inv, id: 'rf-5', items: [{ index: 0, qty: 1 }] });
  assert.equal((await sync(env, token, [{ ...unknown, invoice_id: 'nope' }])).body.results[0].reason, 'unknown_invoice');

  const wrongDay = { ...makeRefund({ invoice: inv, id: 'rf-6', items: [{ index: 0, qty: 1 }], prior: [good] }), business_date: '2026-12-07' };
  assert.equal((await sync(env, token, [wrongDay])).body.results[0].reason, 'bad_business_date');
  env.DB.close();
});

test('two refunds sent together cannot go over the invoice: the later one is dropped on every device', async () => {
  const env = makeEnv();
  const { token } = await setupShop(env);
  const inv = makeInvoice({ deviceCode: 'ABCD', seq: 1, id: 'inv-race',
    lines: [{ product_id: 'p-a', name_ar: 'أ', name_en: 'A', unit_price: 3000, qty: 2, tax_rate: 0 }] });
  await sync(env, token, [inv]);
  const r1 = makeRefund({ invoice: inv, id: 'rf-a', items: [{ index: 0, qty: 2 }], at: inv.created_at + 1000 });
  const r2 = makeRefund({ invoice: inv, id: 'rf-b', items: [{ index: 0, qty: 2 }], at: inv.created_at + 2000, deviceId: 'dev-b' });
  const [a, b] = await Promise.all([sync(env, token, [r1]), sync(env, token, [r2])]);
  const statuses = [a.body.results[0], b.body.results[0]].map((x) => x.status).sort();
  assert.deepEqual(statuses, ['applied', 'rejected']);
  const pulled = await call(env, 'POST', '/api/sync', { token, body: { changes: [], since: 0 } });
  const live = pulled.body.changes.filter((c) => c.entity === 'refunds' && !c.deleted);
  assert.equal(live.length, 1);
  assert.equal(live[0].id, 'rf-a');
  env.DB.close();
});

test('reports match the on-device summary for the same records', async () => {
  const env = makeEnv();
  const { token } = await setupShop(env);
  const invoices = [];
  const refunds = [];
  let seq = 0;
  for (let i = 0; i < 120; i++) {
    seq++;
    const day = i % 3 === 0 ? DAY1 + 3600e3 * 12 : DAY1 + 86400e3 * 0 + 3600e3 * 2 + i * 1000 * 60; // same Cairo day
    const lines = [
      { product_id: `p-${i % 7}`, name_ar: 'ص', name_en: `Item ${i % 7}`, unit_price: 2500 + (i % 5) * 100, qty: 1 + (i % 3), tax_rate: 1400, discount: i % 4 === 0 ? { type: 'pct', value: 1000 } : null },
      { product_id: `p-${(i + 3) % 7}`, name_ar: 'ص', name_en: `Item ${(i + 3) % 7}`, unit_price: 999, qty: 1, tax_rate: 0 },
    ];
    invoices.push(makeInvoice({ deviceCode: 'ABCD', seq, id: `inv-${i}`, at: day, lines, cardShare: i % 2 ? 500 : 0 }));
  }
  for (let i = 0; i < 10; i++) {
    const inv = { ...makeInvoice({ deviceCode: 'WXYZ', seq: i + 1, id: `void-${i}`, status: 'voided' }) };
    invoices.push(inv);
  }
  for (let i = 0; i < 30; i++) {
    const inv = invoices[i];
    const prior = refunds.filter((r) => r.invoice_id === inv.id).flatMap((r) => r.items);
    const rf = makeRefund({ invoice: inv, id: `rf-${i}`, items: [{ index: 0, qty: 1 }], prior, at: inv.created_at + 5 * 60 * 1000, deviceId: 'dev-b' });
    refunds.push(rf);
  }
  for (let i = 0; i < invoices.length; i += 100) {
    const r = await sync(env, token, invoices.slice(i, i + 100));
    assert.equal(r.body.results.filter((x) => x.status !== 'applied').length, 0, JSON.stringify(r.body.results.filter((x) => x.status !== 'applied').slice(0, 3)));
  }
  assert.equal((await sync(env, token, refunds)).body.results.filter((x) => x.status === 'applied').length, 30);
  const day = '2026-12-05';
  const rep = await call(env, 'GET', `/api/reports?from=${day}&to=${day}`, { token });
  assert.equal(rep.status, 200);
  const local = summarize(invoices, refunds, { from: day, to: day });
  assert.equal(rep.body.totals.invoices, local.totals.invoices);
  assert.equal(rep.body.totals.gross, local.totals.gross);
  assert.equal(rep.body.totals.refunds, local.totals.refunds);
  assert.equal(rep.body.totals.net, local.totals.net);
  assert.equal(rep.body.totals.tax, local.totals.tax);
  assert.equal(rep.body.totals.discount, local.totals.discount);
  for (const m of ['cash', 'card']) {
    const a = rep.body.byPayment.find((p) => p.method === m);
    const b = local.byPayment.find((p) => p.method === m);
    assert.deepEqual([a.sales, a.refunds, a.net], [b.sales, b.refunds, b.net], m);
  }
  const itemsLocal = new Map(local.byItem.map((i) => [i.product_id, i]));
  for (const it of rep.body.byItem) {
    const l = itemsLocal.get(it.product_id);
    assert.deepEqual([it.qty, it.amount], [l.qty, l.amount], it.product_id);
  }
  assert.equal(rep.body.byItem.length, itemsLocal.size);
  assert.equal((await call(env, 'GET', '/api/reports?from=2026-12-06&to=2026-12-05', { token })).status, 400);
  env.DB.close();
});

test('backup: manual backup downloads every record, restore needs confirmation and brings data back', async () => {
  const env = makeEnv();
  const { token } = await setupShop(env);
  await sync(env, token, [tab('t-keep', 'table-1', { updated_at: 10 })]);
  const b = await call(env, 'POST', '/api/admin/backups', { token });
  assert.equal(b.status, 200);
  assert.equal(b.body.records, await rowCount(env, 'SELECT COUNT(*) AS n FROM records'));
  const dl = await env.DB.prepare('SELECT 1').first();
  assert.ok(dl !== undefined);
  const res = await worker.fetch(new Request(`http://test.local/api/admin/backups/${b.body.id}`, { headers: { authorization: `Bearer ${token}` } }), env);
  assert.equal(res.status, 200);
  const file = JSON.parse(await res.text());
  assert.equal(file.records.length, b.body.records);

  await sync(env, token, [tab('t-new', 'table-2', { updated_at: 20 })]);
  assert.equal((await call(env, 'POST', `/api/admin/backups/${b.body.id}/restore`, { token, body: {} })).status, 400);
  const rs = await call(env, 'POST', `/api/admin/backups/${b.body.id}/restore`, { token, body: { confirm: 'RESTORE' } });
  assert.equal(rs.status, 200);
  assert.equal(rs.body.restored, b.body.records);
  assert.equal(await rowCount(env, "SELECT COUNT(*) AS n FROM records WHERE id = 't-new'"), 0);
  assert.equal(await rowCount(env, "SELECT COUNT(*) AS n FROM records WHERE id = 't-keep'"), 1);
  const list = await call(env, 'GET', '/api/admin/backups', { token });
  assert.ok(list.body.backups.some((x) => x.kind === 'pre-restore'));
  assert.equal((await call(env, 'POST', '/api/admin/backups/nope/restore', { token, body: { confirm: 'RESTORE' } })).status, 404);
  env.DB.close();
});

test('scheduled backups keep the newest 14', async () => {
  const env = makeEnv();
  const { token } = await setupShop(env);
  for (let i = 0; i < 16; i++) {
    const waits = [];
    await worker.scheduled({ cron: '0 1 * * *' }, env, { waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
  }
  const list = await call(env, 'GET', '/api/admin/backups', { token });
  assert.equal(list.body.backups.filter((x) => x.kind === 'auto').length, 14);
  const chunks = await rowCount(env, 'SELECT COUNT(*) AS n FROM backup_chunks');
  assert.ok(chunks >= 14);
  env.DB.close();
});
