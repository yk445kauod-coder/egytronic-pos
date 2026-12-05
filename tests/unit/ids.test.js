import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newDeviceCode, formatNumber, parseNumber, nextNumber, compareStamp, shouldApply, nextStamp, mergeInto, NUMBER_RE } from '../../public/js/core/ids.js';

test('invoice numbers are device code plus a 6 digit sequence', () => {
  assert.equal(formatNumber('K7PQ', 1), 'K7PQ-000001');
  assert.equal(formatNumber('K7PQ', 123456), 'K7PQ-123456');
  assert.throws(() => formatNumber('K7PO', 1), { code: 'bad_device_code' });
  assert.throws(() => formatNumber('K7PQ', 0), { code: 'bad_sequence' });
  assert.throws(() => formatNumber('K7PQ', 1000000), { code: 'bad_sequence' });
  assert.deepEqual(parseNumber('K7PQ-000042'), { deviceCode: 'K7PQ', seq: 42 });
  assert.equal(parseNumber('bad'), null);
});

test('next number counts up from the till counter', () => {
  assert.deepEqual(nextNumber('ABCD', 0), { number: 'ABCD-000001', seq: 1 });
  assert.deepEqual(nextNumber('ABCD', 41), { number: 'ABCD-000042', seq: 42 });
});

test('device codes only use unambiguous characters', () => {
  let i = 0;
  const rb = (n) => Uint8Array.from({ length: n }, () => (i++ * 37) % 256);
  for (let k = 0; k < 200; k++) {
    const code = newDeviceCode(rb);
    assert.match(code, /^[A-HJ-NP-Z2-9]{4}$/);
    assert.ok(NUMBER_RE.test(`${code}-000001`));
  }
});

test('the newer copy wins, ties are broken by device id', () => {
  assert.equal(compareStamp({ updated_at: 5, device_id: 'a' }, { updated_at: 4, device_id: 'z' }), 1);
  assert.equal(compareStamp({ updated_at: 5, device_id: 'b' }, { updated_at: 5, device_id: 'a' }), 1);
  assert.equal(compareStamp({ updated_at: 5, device_id: 'a' }, { updated_at: 5, device_id: 'a' }), 0);
  assert.equal(shouldApply({ updated_at: 1, device_id: 'a' }, undefined), true);
});

test('sync merge gives the same result in any order (convergence)', () => {
  const recs = [
    { entity: 'tabs', id: 't', updated_at: 10, device_id: 'phone', status: 'open' },
    { entity: 'tabs', id: 't', updated_at: 12, device_id: 'pos', status: 'merged' },
    { entity: 'tabs', id: 't', updated_at: 12, device_id: 'phone', status: 'closed' },
    { entity: 'products', id: 'p', updated_at: 3, device_id: 'pos', price: 1 },
  ];
  const perms = [[0, 1, 2, 3], [3, 2, 1, 0], [1, 0, 3, 2], [2, 3, 0, 1]];
  const results = perms.map((p) => {
    const m = new Map();
    mergeInto(m, p.map((i) => recs[i]));
    return JSON.stringify([...m.entries()].sort());
  });
  assert.ok(results.every((r) => r === results[0]));
  const m = new Map();
  mergeInto(m, recs);
  assert.equal(m.get('tabs/t').status, 'merged', 'same time: larger device id wins');
});

test('local clock never goes backwards', () => {
  assert.equal(nextStamp(100, 50), 101);
  assert.equal(nextStamp(100, 300), 300);
});
