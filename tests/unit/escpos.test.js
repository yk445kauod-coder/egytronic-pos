import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CMD, EscPos, encodeText, pairLines, receiptBytes, testPageBytes, drawerBytes, WIDTH } from '../../public/js/core/escpos.js';

const INV = {
  number: 'ABCD-000042', created_at: Date.parse('2026-12-05T10:00:00Z'), staff_name: 'Mona', status: 'paid',
  lines: [
    { name_en: 'Latte', name_ar: 'لاتيه', qty: 2, unit_price: 3000, total: 6000 },
    { name_en: 'Croissant', name_ar: '', qty: 1, unit_price: 2550, total: 2550 },
  ],
  subtotal: 8550, discount_total: 0, tax: 1197, total: 8550,
  payments: [{ method: 'cash', amount: 9000 }], change: 450,
};
const SHOP = { name_en: 'Nile Cafe', name_ar: 'كافيه النيل', address: '12 Tahrir St', tax_no: '123-456' };

const text = (bytes) => Buffer.from(bytes).toString('latin1');
const CUT = [0x1d, 0x56, 0x42, 0x00];

test('init, bold, alignment and cut are the exact ESC/POS bytes', () => {
  assert.deepEqual([...CMD.init], [0x1b, 0x40]);
  assert.deepEqual(CMD.bold(true), [0x1b, 0x45, 0x01]);
  assert.deepEqual(CMD.bold(false), [0x1b, 0x45, 0x00]);
  assert.deepEqual(CMD.align('left'), [0x1b, 0x61, 0x00]);
  assert.deepEqual(CMD.align('center'), [0x1b, 0x61, 0x01]);
  assert.deepEqual(CMD.align('right'), [0x1b, 0x61, 0x02]);
  assert.deepEqual(CMD.cut, CUT);
});

test('cash drawer kick is ESC p with pin 2 by default and pin 5 on request', () => {
  assert.deepEqual(CMD.drawer(), [0x1b, 0x70, 0x00, 0x19, 0xfa]);
  assert.deepEqual(CMD.drawer(2), [0x1b, 0x70, 0x00, 0x19, 0xfa]);
  assert.deepEqual(CMD.drawer(5), [0x1b, 0x70, 0x01, 0x19, 0xfa]);
  assert.deepEqual([...drawerBytes()], [0x1b, 0x40, 0x1b, 0x70, 0x00, 0x19, 0xfa]);
});

test('the builder writes text, bold and alignment in order', () => {
  const bytes = new EscPos().bold(true).text('A').bold(false).align('right').toBytes();
  assert.deepEqual([...bytes], [0x1b, 0x40, 0x1b, 0x45, 0x01, 0x41, 0x1b, 0x45, 0x00, 0x1b, 0x61, 0x02]);
});

test('text is printable ASCII; other characters become "?"', () => {
  assert.deepEqual(encodeText('Hi é?'), [0x48, 0x69, 0x20, 0x3f, 0x3f]);
  assert.equal(text(encodeText('كوب')), '???');
  assert.equal(text(encodeText('a\nb')), 'a?b');
});

test('two-column lines fill the width, and a long label moves the amount to the next line', () => {
  const one = pairLines('Latte', '60.00', 20);
  assert.equal(one.length, 1);
  assert.equal(one[0].length, 20);
  assert.ok(one[0].endsWith('60.00'));
  const two = pairLines('A very long item name that does not fit', '60.00', 20);
  assert.equal(two.length, 2);
  assert.equal(two[1].length, 20);
  assert.ok(two[1].endsWith('60.00'));
});

test('the 80 mm receipt has the totals, the cash line and the cut at the end', () => {
  const bytes = receiptBytes(INV, SHOP);
  const t = text(bytes);
  assert.ok(t.includes('Nile Cafe'));
  assert.ok(t.includes('Invoice no.: ABCD-000042'));
  assert.ok(t.includes('85.50 EGP'));
  assert.match(t, /Cash\s+90\.00/);
  assert.match(t, /Change\s+4\.50/);
  assert.deepEqual([...bytes.slice(-4)], CUT);
  // Bold is switched on for the total and off again.
  assert.ok(t.includes('\x1bE\x01'));
  assert.ok(t.includes('\x1bE\x00'));
});

test('each printed line fits the 48-character width of an 80 mm roll', () => {
  // Strip the bold and alignment commands (ESC E n, ESC a n, ESC @) before measuring the printed text.
  const lines = text(receiptBytes(INV, SHOP)).split('\n').map((l) => l.replace(/\x1b[\x40\x45\x61][\x00-\x02]?/g, ''));
  for (const l of lines) assert.ok(l.length <= WIDTH, `too wide: "${l}"`);
});

test('the cash drawer pulse goes first on the receipt only when asked for', () => {
  const plain = [...receiptBytes(INV, SHOP)];
  assert.deepEqual(plain.slice(0, 2), [0x1b, 0x40]);
  assert.notDeepEqual(plain.slice(2, 7), [0x1b, 0x70, 0x00, 0x19, 0xfa]);
  const kicked = [...receiptBytes(INV, SHOP, { drawer: true })];
  assert.deepEqual(kicked.slice(2, 7), [0x1b, 0x70, 0x00, 0x19, 0xfa]);
});

test('a voided invoice says VOIDED on the slip', () => {
  assert.ok(text(receiptBytes({ ...INV, status: 'voided' }, SHOP)).includes('VOIDED'));
});

test('the test page has the width line, bold and a cut at the end', () => {
  const bytes = testPageBytes('Nile Cafe', 'now');
  const t = text(bytes);
  assert.ok(t.includes('TEST PAGE'));
  assert.ok(t.includes(`Line width: ${WIDTH} characters`));
  assert.deepEqual([...bytes.slice(-4)], CUT);
});
