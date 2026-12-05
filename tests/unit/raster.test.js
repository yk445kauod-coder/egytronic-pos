import test from 'node:test';
import assert from 'node:assert/strict';
import { rasterBytes, packMono, bytesPerRow, hasArabic, PAPER_DOTS } from '../../public/js/core/raster.js';
import { drawerBytes, testPageSteps, testPageBytes, rasterTargets, slipBytes, EscPos } from '../../public/js/core/escpos.js';

const blank = (w, h) => new Uint8Array(bytesPerRow(w) * h);

test('GS v 0 header for a 576-dot line: 72 bytes per row, one row', () => {
  const bits = blank(576, 1);
  const out = rasterBytes(576, 1, bits);
  assert.deepEqual(out.slice(0, 8), [0x1d, 0x76, 0x30, 0x00, 72, 0, 1, 0]);
});

test('bitmap length for a 576-dot line is 72 bytes per row times the height', () => {
  for (const h of [1, 24, 40]) {
    const out = rasterBytes(576, h, blank(576, h));
    assert.equal(out.length, 8 + 72 * h);
  }
});

test('a 384-dot (58 mm) line is 48 bytes per row', () => {
  assert.equal(PAPER_DOTS[58], 384);
  assert.equal(bytesPerRow(384), 48);
  const out = rasterBytes(384, 10, blank(384, 10));
  assert.deepEqual(out.slice(0, 8), [0x1d, 0x76, 0x30, 0x00, 48, 0, 10, 0]);
  assert.equal(out.length, 8 + 48 * 10);
});

test('width and height are little-endian across two bytes', () => {
  const out = rasterBytes(576, 300, blank(576, 300));
  assert.equal(out[6], 300 & 0xff);
  assert.equal(out[7], (300 >> 8) & 0xff);
});

test('rasterBytes refuses bad sizes and wrong bit lengths', () => {
  assert.throws(() => rasterBytes(0, 1, blank(8, 1)), RangeError);
  assert.throws(() => rasterBytes(576, 0, blank(576, 1)), RangeError);
  assert.throws(() => rasterBytes(576, 1, blank(576, 2)), RangeError);
  assert.throws(() => rasterBytes(576, 0x10000, new Uint8Array(72 * 0x10000)), RangeError);
});

test('packMono puts a black dot at the high bit of its byte', () => {
  // 8x1 image, only the first dot is black (dark pixel), the rest white.
  const rgba = new Uint8Array(8 * 4).fill(255);
  rgba.set([0, 0, 0, 255], 0);
  const bits = packMono(rgba, 8, 1);
  assert.deepEqual([...bits], [0x80]);
  // Dot 9 (second byte, high bit) black.
  const rgba2 = new Uint8Array(16 * 4).fill(255);
  rgba2.set([0, 0, 0, 255], 8 * 4);
  assert.deepEqual([...packMono(rgba2, 16, 1)], [0x00, 0x80]);
});

test('packMono treats transparent pixels as white', () => {
  const rgba = new Uint8Array(8 * 4); // all zero: transparent black
  assert.deepEqual([...packMono(rgba, 8, 1)], [0x00]);
});

test('drawer bytes are unchanged: reset then pin 2 pulse', () => {
  assert.deepEqual([...drawerBytes()], [0x1b, 0x40, 0x1b, 0x70, 0x00, 25, 250]);
  assert.deepEqual([...drawerBytes(5)], [0x1b, 0x40, 0x1b, 0x70, 0x01, 25, 250]);
});

test('Arabic lines are the only raster targets in automatic mode', () => {
  const steps = testPageSteps('Nile Cafe', 'now', 48);
  const targets = rasterTargets(steps, 'auto');
  assert.equal(targets.length, 1);
  assert.ok(steps[targets[0]].s.includes('كوب'));
});

test('text mode gives no raster targets; raster mode gives every printed line', () => {
  const steps = testPageSteps('Nile Cafe', 'now', 48);
  assert.deepEqual(rasterTargets(steps, 'text'), []);
  const all = rasterTargets(steps, 'raster');
  const printed = steps.filter((s) => (s.k === 'line' || s.k === 'pair') && (s.s ?? s.l).trim()).length;
  assert.equal(all.length, printed);
});

test('text-only output keeps the question marks for Arabic', () => {
  const bytes = [...testPageBytes('Nile Cafe', 'now', 48)];
  const text = Buffer.from(bytes).toString('latin1');
  assert.ok(text.includes('Arabic text: ??? ????? 12'));
});

test('an Arabic line drawn as a picture sends GS v 0 and no question marks for that line', () => {
  const steps = testPageSteps('Nile Cafe', 'now', 48);
  const idx = rasterTargets(steps, 'auto')[0];
  const img = { width: 576, height: 2, bits: blank(576, 2) };
  const bytes = [...slipBytes(steps, { [idx]: img })];
  const at = bytes.findIndex((b, i) => b === 0x1d && bytes[i + 1] === 0x76 && bytes[i + 2] === 0x30);
  assert.ok(at > 0, 'GS v 0 present');
  assert.deepEqual(bytes.slice(at, at + 8), [0x1d, 0x76, 0x30, 0x00, 72, 0, 2, 0]);
  const text = Buffer.from(bytes).toString('latin1');
  assert.ok(!text.includes('Arabic text'), 'the picture line is not also sent as text');
});

test('the slip ends with feed and the partial cut', () => {
  const bytes = [...testPageBytes('Nile Cafe', 'now', 48)];
  assert.deepEqual(bytes.slice(-4), [0x1d, 0x56, 0x42, 0x00]);
  assert.deepEqual(bytes.slice(-7, -4), [0x1b, 0x64, 3]);
});

test('EscPos image writes the same header as rasterBytes', () => {
  const img = { width: 576, height: 3, bits: blank(576, 3) };
  const bytes = new EscPos().image(img).toBytes();
  assert.deepEqual([...bytes].slice(2), rasterBytes(576, 3, img.bits));
});

test('hasArabic detects Arabic letters only', () => {
  assert.equal(hasArabic('كوب'), true);
  assert.equal(hasArabic('Latte 12'), false);
});
