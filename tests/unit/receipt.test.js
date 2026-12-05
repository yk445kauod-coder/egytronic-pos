import { test } from 'node:test';
import assert from 'node:assert/strict';
import { receiptModel, receiptHtml, plainReceiptHtml, invoiceHtml, money, esc } from '../../public/js/core/receipt.js';
import { PosError } from '../../public/js/core/money.js';

const SHOP = { name_en: 'Nile Café', name_ar: 'كافيه النيل', address: '12 Tahrir St, Cairo', tax_no: '123-456-789' };

const INV = {
  number: 'ABCD-000042', created_at: Date.parse('2026-12-05T10:00:00Z'), staff_name: 'Mona', status: 'paid',
  lines: [
    { name_en: 'Latte', name_ar: 'لاتيه', qty: 2, unit_price: 3000, total: 6000 },
    { name_en: 'Croissant', name_ar: '', qty: 1, unit_price: 2550, total: 2550 },
  ],
  subtotal: 8550, discount_total: 0, tax: 1197, total: 8550,
  payments: [{ method: 'cash', amount: 9000 }], change: 450,
};

test('money turns piasters into two decimals', () => {
  assert.equal(money(1250), '12.50');
  assert.equal(money(0), '0.00');
  assert.equal(money(undefined), '0.00');
  assert.equal(money(5), '0.05');
});

test('escaping keeps names from being read as markup', () => {
  assert.equal(esc('<img src=x onerror="a">&\'"'), '&lt;img src=x onerror=&quot;a&quot;&gt;&amp;&#39;&quot;');
});

test('the model picks names and shop details in the chosen language', () => {
  const en = receiptModel(INV, SHOP, 'en', 'Egytronic POS');
  assert.equal(en.shopName, 'Nile Café');
  assert.equal(en.rows[0].name, 'Latte');
  assert.equal(en.rows[0].unit, '30.00');
  assert.equal(en.rows[0].total, '60.00');
  assert.equal(en.total, '85.50');
  assert.equal(en.change, '4.50');
  assert.equal(en.payments[0].label, 'Cash');
  assert.equal(en.date.includes('05/12/2026'), true, en.date);
  assert.equal(en.date.includes('12:00'), true, 'business time is Cairo time (UTC+2 in December)');
  const ar = receiptModel(INV, SHOP, 'ar', 'Egytronic POS');
  assert.equal(ar.shopName, 'كافيه النيل');
  assert.equal(ar.payments[0].label, 'كاش');
  assert.equal(ar.labels.total, 'الإجمالي المطلوب');
  // A line with no Arabic name falls back to the English name.
  assert.equal(ar.rows[1].name, 'Croissant');
});

test('the model falls back to a default shop name and skips blank shop details', () => {
  const m = receiptModel(INV, {}, 'en', 'Egytronic POS');
  assert.equal(m.shopName, 'Egytronic POS');
  assert.equal(m.address, '');
  assert.equal(m.taxNo, '');
});

test('a receipt needs at least one line', () => {
  assert.throws(() => receiptModel({ ...INV, lines: [] }, SHOP), (e) => e instanceof PosError && e.code === 'no_lines');
  assert.throws(() => receiptModel(null, SHOP), (e) => e.code === 'no_lines');
});

test('the 80 mm slip shows the shop, invoice number, items, totals, payment and thank-you line', () => {
  const html = plainReceiptHtml(receiptModel(INV, SHOP, 'en'));
  assert.match(html, /class="receipt"/);
  assert.match(html, /<h3>Nile Café<\/h3>/);
  assert.match(html, /12 Tahrir St, Cairo/);
  assert.match(html, /Tax no\.: 123-456-789/);
  assert.match(html, /data-testid="invoice-number">ABCD-000042</);
  assert.match(html, /<td>2 x Latte<\/td><td>60\.00<\/td>/);
  assert.match(html, /Total: 85\.50 EGP/);
  assert.match(html, /Cash: 90\.00/);
  assert.match(html, /Change: 4\.50/);
  assert.match(html, /Thank you for your visit!/);
  assert.doesNotMatch(html, /Discounts/);
});

test('the slip leaves out the address and tax number when the shop has none', () => {
  const html = plainReceiptHtml(receiptModel(INV, { name_en: 'Shop' }, 'en'));
  assert.doesNotMatch(html, /Tax no\./);
  assert.doesNotMatch(html, /Address/);
});

test('the invoice has the header, an item table with numbers, totals, payment and footer', () => {
  const html = invoiceHtml(receiptModel(INV, SHOP, 'en'));
  assert.match(html, /class="invoice"/);
  assert.match(html, /<h2>Nile Café<\/h2>/);
  assert.match(html, /Address: 12 Tahrir St, Cairo/);
  assert.match(html, /Tax no\.: 123-456-789/);
  assert.match(html, /Tax invoice/);
  assert.match(html, /Invoice no\.: <b data-testid="invoice-number">ABCD-000042<\/b>/);
  assert.match(html, /<td>1<\/td><td>Latte<\/td><td>2<\/td><td>30\.00<\/td><td>60\.00<\/td>/);
  assert.match(html, /<td>2<\/td><td>Croissant<\/td><td>1<\/td><td>25\.50<\/td><td>25\.50<\/td>/);
  assert.match(html, /<span>Tax<\/span><span>11\.97<\/span>/);
  assert.match(html, /class="inv-grand"><span>Total<\/span><span>85\.50 EGP<\/span>/);
  assert.match(html, /Paid \(Cash\)<\/span><span>90\.00/);
  assert.match(html, /<span>Change<\/span><span>4\.50<\/span>/);
  assert.match(html, /Thank you for your visit!/);
});

test('discounts show only when there are some, and voided invoices are marked', () => {
  const discounted = { ...INV, discount_total: 500 };
  assert.match(invoiceHtml(receiptModel(discounted, SHOP, 'en')), /<span>Discounts<\/span><span>-5\.00<\/span>/);
  assert.match(plainReceiptHtml(receiptModel(discounted, SHOP, 'en')), /Discounts: -5\.00/);
  const voided = { ...INV, status: 'voided' };
  assert.match(invoiceHtml(receiptModel(voided, SHOP, 'en')), /inv-void/);
  assert.match(plainReceiptHtml(receiptModel(voided, SHOP, 'en')), /VOIDED/);
  assert.doesNotMatch(invoiceHtml(receiptModel(INV, SHOP, 'en')), /inv-void/);
});

test('a name with markup in it is shown as text in both layouts', () => {
  const evil = { ...INV, lines: [{ name_en: '<script>x</script>', qty: 1, unit_price: 100, total: 100 }] };
  const m = receiptModel(evil, { name_en: '<b>Shop</b>' }, 'en');
  assert.doesNotMatch(plainReceiptHtml(m), /<script>|<b>Shop/);
  assert.doesNotMatch(invoiceHtml(m), /<script>|<b>Shop/);
  assert.match(invoiceHtml(m), /&lt;script&gt;x&lt;\/script&gt;/);
});

test('receiptHtml picks the layout and refuses an unknown one', () => {
  const m = receiptModel(INV, SHOP, 'en');
  assert.match(receiptHtml(m, 'invoice'), /class="invoice"/);
  assert.match(receiptHtml(m, 'plain'), /class="receipt"/);
  assert.throws(() => receiptHtml(m, 'pdf'), (e) => e.code === 'bad_style');
});

test('the Arabic invoice is written in Arabic and keeps Arabic names', () => {
  const html = invoiceHtml(receiptModel(INV, SHOP, 'ar'));
  assert.match(html, /فاتورة ضريبية/);
  assert.match(html, /كافيه النيل/);
  assert.match(html, /لاتيه/);
  assert.match(html, /شكرًا لزيارتكم!/);
});
