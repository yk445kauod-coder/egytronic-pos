import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BACKUP_FORMAT, BACKUP_VERSION, buildBackup, parseBackup, backupFileName } from '../../public/js/core/backup.js';

const rec = (entity, id, extra = {}) => ({ entity, id, device_id: 'd1', updated_at: 1000 + id.length, deleted: 0, ...extra });

test('backup document has the format, version, count and invoice counter', () => {
  const doc = buildBackup([rec('products', 'p1', { key: 'products/p1' }), rec('staff', 's1')], { counter: 7, now: 555 });
  assert.equal(doc.format, BACKUP_FORMAT);
  assert.equal(doc.version, BACKUP_VERSION);
  assert.equal(doc.created_at, 555);
  assert.equal(doc.counter, 7);
  assert.equal(doc.count, 2);
  assert.equal(doc.records.length, 2);
  assert.equal(doc.records[0].key, undefined, 'the IndexedDB key is not written to the file');
});

test('backup round trip gives back the same records and counter', () => {
  const records = [rec('products', 'p1', { name_en: 'Tea', price: 1500 }), rec('invoices', 'i1', { number: 'ABCD-000001', total: 3000 })];
  const text = JSON.stringify(buildBackup(records, { counter: 1, now: 42 }));
  const back = parseBackup(text);
  assert.equal(back.counter, 1);
  assert.equal(back.created_at, 42);
  assert.deepEqual(back.records, records);
});

test('parseBackup refuses files that are not ours', () => {
  const good = buildBackup([rec('products', 'p1')], { counter: 0, now: 1 });
  const bad = [
    'not json',
    '',
    'null',
    JSON.stringify({ ...good, format: 'other' }),
    JSON.stringify({ ...good, version: 2 }),
    JSON.stringify({ ...good, records: 'x' }),
    JSON.stringify({ ...good, count: 5 }),
    JSON.stringify({ ...good, records: [{ entity: 'products', id: 'p1', updated_at: 1.5 }] }),
    JSON.stringify({ ...good, records: [{ entity: 5, id: 'p1', updated_at: 1 }] }),
    JSON.stringify({ ...good, records: [rec('products', 'p1'), rec('products', 'p1')], count: 2 }),
  ];
  for (const text of bad) assert.throws(() => parseBackup(text), { code: 'bad_backup' }, text);
});

test('parseBackup gives a zero counter when the file has none', () => {
  const doc = { format: BACKUP_FORMAT, version: BACKUP_VERSION, records: [] };
  assert.deepEqual(parseBackup(JSON.stringify(doc)), { counter: 0, records: [], created_at: null });
});

test('backup file name uses the Cairo local date and time', () => {
  // 2026-12-05 11:53 UTC is 13:53 in Cairo (UTC+2 in winter).
  const ms = Date.UTC(2026, 11, 5, 11, 53);
  assert.equal(backupFileName(ms), 'egytronic-backup-2026-12-05-1353.json');
});
