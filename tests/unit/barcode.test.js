import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCode, findByBarcode, barcodeTaken, cameraSupport } from '../../public/js/core/barcode.js';
import { PosError } from '../../public/js/core/money.js';

const PRODUCTS = [
  { id: 'P1', name_en: 'Espresso', barcode: '6221000123456' },
  { id: 'P2', name_en: 'Croissant', barcode: '  6221000999999 ' },
  { id: 'P3', name_en: 'Old', barcode: '6221000123456', deleted: 1 },
  { id: 'P4', name_en: 'No code', barcode: '' },
];

test('a scanner line is cleaned: spaces, tabs and control characters at the ends are dropped', () => {
  assert.equal(normalizeCode('  6221000123456\r\n'), '6221000123456');
  assert.equal(normalizeCode('\t6221000123456\u0000'), '6221000123456');
  assert.equal(normalizeCode('AB-12/3'), 'AB-12/3');
  assert.equal(normalizeCode(''), '');
  assert.equal(normalizeCode('   '), '');
});

test('text that cannot be a code is refused', () => {
  assert.throws(() => normalizeCode('12'), (e) => e instanceof PosError && e.code === 'bad_barcode');
  assert.throws(() => normalizeCode('x'.repeat(65)), (e) => e.code === 'bad_barcode');
  assert.throws(() => normalizeCode('6221<script>'), (e) => e.code === 'bad_barcode');
  assert.throws(() => normalizeCode('إسبريسو'), (e) => e.code === 'bad_barcode');
});

test('a scanned code finds the product that carries it, ignoring deleted products', () => {
  assert.equal(findByBarcode(PRODUCTS, '6221000123456\n').id, 'P1');
  assert.equal(findByBarcode(PRODUCTS, '6221000999999').id, 'P2');
  assert.equal(findByBarcode(PRODUCTS, '0000000000000'), null);
  assert.equal(findByBarcode(PRODUCTS, ''), null);
});

test('an odd stored code never breaks the lookup, it just does not match', () => {
  const odd = [{ id: 'PX', barcode: 'إسبريسو 1' }, { id: 'PY', barcode: '6221000777777' }];
  assert.equal(findByBarcode(odd, '6221000777777').id, 'PY');
  assert.equal(findByBarcode(odd, 'إسبريسو 1'), null);
});

test('barcodeTaken warns about a code used by another active product', () => {
  assert.equal(barcodeTaken(PRODUCTS, '6221000123456', 'P9'), true);
  assert.equal(barcodeTaken(PRODUCTS, '6221000123456', 'P1'), false, 'the product itself is not a clash');
  assert.equal(barcodeTaken(PRODUCTS, '6221000000001', 'P9'), false);
  assert.equal(barcodeTaken(PRODUCTS, '', 'P9'), false);
});

test('camera reading needs a barcode reader and a camera stream, and says which is missing', () => {
  assert.equal(cameraSupport({}), 'no_detector');
  assert.equal(cameraSupport({ BarcodeDetector: function () {} }), 'no_camera');
  assert.equal(cameraSupport({ BarcodeDetector: function () {}, mediaDevices: {} }), 'no_camera');
  assert.equal(cameraSupport({ BarcodeDetector: function () {}, mediaDevices: { getUserMedia() {} } }), 'ok');
});
