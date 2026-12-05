import { test } from 'node:test';
import assert from 'node:assert/strict';
import { businessDate, priceLines, verifyInvoice, summarize, toCsv } from '../../public/js/core/invoice.js';

test('business day follows Cairo time, not UTC', () => {
  assert.equal(businessDate(Date.parse('2026-12-05T21:30:00Z')), '2026-12-05');
  assert.equal(businessDate(Date.parse('2026-12-05T22:30:00Z')), '2026-12-06');
});

function makeInvoice(over = {}, settings = { tax_inclusive: true }) {
  const created_at = Date.parse('2026-12-05T10:00:00Z');
  const priced = priceLines([
    { product_id: 'p1', name_ar: 'قهوة', name_en: 'Coffee', unit_price: 3000, qty: 2, tax_rate: 1400 },
    { product_id: 'p2', name_ar: 'كيك', name_en: 'Cake', unit_price: 5000, qty: 1, tax_rate: 1400, discount: { type: 'pct', value: 1000 } },
  ], { ...settings, invoice_discount: null });
  const inv = {
    id: 'inv-1', number: 'ABCD-000001', device_code: 'ABCD', created_at, business_date: '2026-12-05',
    status: 'paid', staff_id: 's1', device_id: 'dev1', updated_at: created_at, deleted: 0,
    ...priced,
    payments: [{ method: 'cash', amount: priced.total }],
    ...over,
  };
  return inv;
}

test('a correct invoice verifies', () => {
  assert.equal(verifyInvoice(makeInvoice()), true);
});

test('a changed total, a wrong device prefix or a wrong business day is refused', () => {
  assert.throws(() => verifyInvoice(makeInvoice({ total: 1 })), { code: 'total_mismatch' });
  assert.throws(() => verifyInvoice(makeInvoice({ number: 'ZZZZ-000001' })), { code: 'number_device_mismatch' });
  assert.throws(() => verifyInvoice(makeInvoice({ business_date: '2026-12-06' })), { code: 'bad_business_date' });
  assert.throws(() => verifyInvoice(makeInvoice({ discount_total: 0 })), { code: 'total_mismatch' });
});

test('paid invoices must be fully paid and use known methods', () => {
  const inv = makeInvoice();
  assert.throws(() => verifyInvoice({ ...inv, payments: [{ method: 'cash', amount: inv.total - 1 }] }), { code: 'payment_mismatch' });
  assert.throws(() => verifyInvoice({ ...inv, payments: [{ method: 'crypto', amount: inv.total }] }), { code: 'bad_payment' });
});

test('the invoice keeps its own tax mode: exclusive prices do not verify as inclusive', () => {
  const excl = makeInvoice({}, { tax_inclusive: false });
  assert.equal(excl.tax_inclusive, false);
  assert.equal(verifyInvoice(excl), true);
  assert.throws(() => verifyInvoice({ ...excl, tax_inclusive: true }), { code: 'total_mismatch' });
});

test('summary: voided and deleted invoices count for nothing, refunds count on their own day', () => {
  const a = makeInvoice();
  const b = makeInvoice({ id: 'inv-2', number: 'ABCD-000002', status: 'voided', payments: [] });
  const c = makeInvoice({ id: 'inv-3', number: 'ABCD-000003', deleted: 1 });
  const refund = {
    id: 'r1', invoice_id: 'inv-1', business_date: '2026-12-06', method: 'cash', amount: 1000,
    items: [{ index: 0, product_id: 'p1', name_ar: 'قهوة', name_en: 'Coffee', qty: 1, amount: 1000 }], deleted: 0,
  };
  const s = summarize([a, b, c], [refund], {});
  assert.equal(s.totals.invoices, 1);
  assert.equal(s.totals.gross, a.total);
  assert.equal(s.totals.refunds, 1000);
  assert.equal(s.totals.net, a.total - 1000);
  assert.deepEqual(s.byDay.map((d) => d.day), ['2026-12-05', '2026-12-06']);
  assert.equal(s.byPayment.find((p) => p.method === 'cash').sales, a.total);
  const coffee = s.byItem.find((i) => i.product_id === 'p1');
  assert.equal(coffee.qty, 1);
});

test('CSV quotes commas, quotes and newlines, with CRLF line ends', () => {
  const csv = toCsv(['a', 'b'], [['x,y', 'say "hi"'], ['line\nbreak', 3]]);
  assert.equal(csv, 'a,b\r\n"x,y","say ""hi"""\r\n"line\nbreak",3\r\n');
});
