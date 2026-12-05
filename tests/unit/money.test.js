import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roundDiv, pctOf, allocate, calcInvoice, settle, refundQuote, refundedByLine } from '../../public/js/core/money.js';

test('roundDiv rounds half up on whole piasters', () => {
  assert.equal(roundDiv(5, 2), 3);
  assert.equal(roundDiv(4, 2), 2);
  assert.equal(roundDiv(7, 3), 2);
  assert.equal(roundDiv(5, 3), 2);
  assert.throws(() => roundDiv(-1, 2), { code: 'bad_amount' });
  assert.throws(() => roundDiv(1.5, 2), { code: 'bad_amount' });
});

test('pctOf uses basis points and half-up rounding', () => {
  assert.equal(pctOf(1000, 1400), 140);
  assert.equal(pctOf(333, 1000), 33);
  assert.equal(pctOf(335, 1000), 34);
});

test('allocate always adds up exactly (largest remainder)', () => {
  assert.deepEqual(allocate(10, [1, 1, 1]), [4, 3, 3]);
  assert.deepEqual(allocate(100, [1, 2, 3]), [17, 33, 50]);
  for (let t = 0; t < 300; t++) {
    const w = [1 + (t % 7), 3, 11 + (t % 5), 2];
    const total = t * 137 + 1;
    const out = allocate(total, w);
    assert.equal(out.reduce((a, b) => a + b, 0), total);
  }
  assert.deepEqual(allocate(0, [1, 2]), [0, 0]);
});

test('tax-inclusive line keeps the price and takes tax out of it', () => {
  const c = calcInvoice([{ product_id: 'a', unit_price: 11500, qty: 1, tax_rate: 1400 }], { taxInclusive: true });
  assert.equal(c.total, 11500);
  assert.equal(c.lines[0].base, 10088);
  assert.equal(c.tax, 1412);
  assert.equal(c.base ?? c.taxable, 10088);
});

test('tax-exclusive line adds tax on top', () => {
  const c = calcInvoice([{ product_id: 'a', unit_price: 10000, qty: 1, tax_rate: 1400 }], { taxInclusive: false });
  assert.equal(c.tax, 1400);
  assert.equal(c.total, 11400);
});

test('line discount is applied before tax and is capped at the line value', () => {
  const c = calcInvoice([
    { product_id: 'a', unit_price: 5000, qty: 2, tax_rate: 0, discount: { type: 'pct', value: 1000 } },
    { product_id: 'b', unit_price: 300, qty: 1, tax_rate: 0, discount: { type: 'fixed', value: 99999 } },
  ], { taxInclusive: true });
  assert.equal(c.lines[0].line_discount, 1000);
  assert.equal(c.lines[1].line_discount, 300);
  assert.equal(c.total, 9000);
});

test('invoice discount is shared over lines and adds up exactly', () => {
  const lines = [
    { product_id: 'a', unit_price: 1000, qty: 1, tax_rate: 0 },
    { product_id: 'b', unit_price: 1000, qty: 1, tax_rate: 0 },
    { product_id: 'c', unit_price: 1000, qty: 1, tax_rate: 0 },
  ];
  const c = calcInvoice(lines, { taxInclusive: true, invoiceDiscount: { type: 'fixed', value: 100 } });
  assert.equal(c.invoice_discount, 100);
  assert.equal(c.total, 2900);
  assert.equal(c.lines.reduce((a, l) => a + l.invoice_discount_share, 0), 100);
});

test('invoice percentage discount cannot exceed the amount', () => {
  const c = calcInvoice([{ product_id: 'a', unit_price: 500, qty: 1, tax_rate: 0 }], { taxInclusive: true, invoiceDiscount: { type: 'pct', value: 10000 } });
  assert.throws(() => calcInvoice([{ unit_price: 1, qty: 1 }], { invoiceDiscount: { type: 'pct', value: 10001 } }), { code: 'bad_discount' });
  assert.equal(c.total, 0);
});

test('bad quantities and prices are refused', () => {
  assert.throws(() => calcInvoice([{ unit_price: 100, qty: 0 }]), { code: 'bad_qty' });
  assert.throws(() => calcInvoice([{ unit_price: -1, qty: 1 }]), { code: 'bad_price' });
  assert.throws(() => calcInvoice([{ unit_price: 100, qty: 1.5 }]), { code: 'bad_qty' });
});

test('settle: cash covers the rest, card covers its part, change only in cash', () => {
  assert.deepEqual(settle({ total: 1000, cashTendered: 1500 }), { cash_applied: 1000, change: 500, card_applied: 0 });
  assert.deepEqual(settle({ total: 1000, cardAmount: 400, cashTendered: 600 }), { cash_applied: 600, change: 0, card_applied: 400 });
  assert.throws(() => settle({ total: 1000, cashTendered: 999 }), { code: 'cash_short' });
  assert.throws(() => settle({ total: 1000, cardAmount: 1001 }), { code: 'card_over_total' });
});

const invLines = [
  { index: 0, qty: 3, total: 3000 },
  { index: 1, qty: 1, total: 1001 },
];

test('refund quote prices part quantities and the last part takes the exact remainder', () => {
  const q1 = refundQuote(invLines, [], [{ index: 0, qty: 1 }]);
  assert.deepEqual(q1, { items: [{ index: 0, qty: 1, amount: 1000 }], amount: 1000 });
  const prior = [{ index: 0, qty: 1, amount: 1000 }];
  const q2 = refundQuote(invLines, prior, [{ index: 0, qty: 2 }]);
  assert.equal(q2.amount, 2000);
  const odd = refundQuote(invLines, [], [{ index: 1, qty: 1 }]);
  assert.equal(odd.amount, 1001);
});

test('refund quote refuses over-refund, duplicates and unknown lines', () => {
  assert.throws(() => refundQuote(invLines, [{ index: 0, qty: 2, amount: 2000 }], [{ index: 0, qty: 2 }]), { code: 'over_refund' });
  assert.throws(() => refundQuote(invLines, [], [{ index: 0, qty: 1 }, { index: 0, qty: 1 }]), { code: 'duplicate_line' });
  assert.throws(() => refundQuote(invLines, [], [{ index: 9, qty: 1 }]), { code: 'bad_line' });
  assert.throws(() => refundQuote(invLines, [], [{ index: 0, qty: 0 }]), { code: 'bad_qty' });
});

test('refundedByLine sums the refund history per line', () => {
  const sums = refundedByLine([{ items: [{ index: 0, qty: 1, amount: 1000 }] }, { items: [{ index: 0, qty: 1, amount: 1000 }] }]);
  assert.deepEqual(sums, [{ index: 0, qty: 2, amount: 2000 }]);
});
