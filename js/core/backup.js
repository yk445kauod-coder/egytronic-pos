// Backup file: every record kept on this device, as one JSON document the owner can save and load again.
import { PosError } from './money.js';

export const BACKUP_FORMAT = 'egytronic-pos-backup';
export const BACKUP_VERSION = 1;

// records: plain record objects (any `key` field is dropped). counter: this device's invoice counter.
export function buildBackup(records, { counter = 0, now = Date.now() } = {}) {
  const list = records.map(({ key, ...r }) => r);
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    created_at: now,
    counter,
    count: list.length,
    records: list,
  };
}

// Reads and checks a backup file. Throws PosError('bad_backup') when it is not one of ours.
export function parseBackup(text) {
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new PosError('bad_backup');
  }
  if (!doc || typeof doc !== 'object' || doc.format !== BACKUP_FORMAT || doc.version !== BACKUP_VERSION || !Array.isArray(doc.records)) {
    throw new PosError('bad_backup');
  }
  if (doc.count !== undefined && doc.count !== doc.records.length) throw new PosError('bad_backup');
  const seen = new Set();
  for (const r of doc.records) {
    if (!r || typeof r !== 'object' || typeof r.entity !== 'string' || typeof r.id !== 'string' || !Number.isSafeInteger(r.updated_at)) {
      throw new PosError('bad_backup');
    }
    const k = `${r.entity}/${r.id}`;
    if (seen.has(k)) throw new PosError('bad_backup');
    seen.add(k);
  }
  const counter = Number.isSafeInteger(doc.counter) && doc.counter >= 0 ? doc.counter : 0;
  return { counter, records: doc.records, created_at: Number.isSafeInteger(doc.created_at) ? doc.created_at : null };
}

// File name with the local date and time, e.g. egytronic-backup-2026-12-05-1353.json
export function backupFileName(now, tz = 'Africa/Cairo') {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date(now));
  const v = (type) => parts.find((p) => p.type === type).value;
  return `egytronic-backup-${v('year')}-${v('month')}-${v('day')}-${v('hour')}${v('minute')}.json`;
}
