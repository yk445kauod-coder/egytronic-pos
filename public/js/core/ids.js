// Invoice numbers, record ids and the sync rule that decides which copy of a record wins.
// Numbers are "<device code>-<6 digit sequence>". Each till has its own code and its own
// counter, so tills that work offline never produce the same number.
import { PosError } from './money.js';

export const DEVICE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I
export const NUMBER_RE = /^[A-HJ-NP-Z2-9]{4}-\d{6}$/;

export function newDeviceCode(randomBytes) {
  const bytes = randomBytes(4);
  let s = '';
  for (let i = 0; i < 4; i++) s += DEVICE_ALPHABET[bytes[i] % DEVICE_ALPHABET.length];
  return s;
}

export function formatNumber(deviceCode, seq) {
  if (!/^[A-HJ-NP-Z2-9]{4}$/.test(deviceCode)) throw new PosError('bad_device_code');
  if (!Number.isSafeInteger(seq) || seq < 1 || seq > 999999) throw new PosError('bad_sequence');
  return `${deviceCode}-${String(seq).padStart(6, '0')}`;
}

export function parseNumber(number) {
  if (typeof number !== 'string' || !NUMBER_RE.test(number)) return null;
  const [deviceCode, seq] = number.split('-');
  return { deviceCode, seq: Number(seq) };
}

// Take the next number for a till. `counter` is the last used sequence (0 for a new till).
export function nextNumber(deviceCode, counter) {
  const seq = counter + 1;
  return { number: formatNumber(deviceCode, seq), seq };
}

export function newId(randomUUID) {
  return randomUUID();
}

// Which copy of a record wins: the newer updated_at, then the larger device id on a tie.
export function compareStamp(a, b) {
  if (a.updated_at !== b.updated_at) return a.updated_at > b.updated_at ? 1 : -1;
  if (a.device_id === b.device_id) return 0;
  return a.device_id > b.device_id ? 1 : -1;
}

export function shouldApply(incoming, local) {
  if (!local) return true;
  return compareStamp(incoming, local) > 0;
}

// Local clock that never goes backwards, even if the system clock does.
export function nextStamp(last, now) {
  return Math.max(now, last + 1);
}

// Merge a batch of incoming records into a Map keyed by "entity/id".
// Returns the list of records that were applied (the newer ones).
export function mergeInto(map, incoming) {
  const applied = [];
  for (const rec of incoming) {
    const key = `${rec.entity}/${rec.id}`;
    if (shouldApply(rec, map.get(key))) {
      map.set(key, rec);
      applied.push(rec);
    }
  }
  return applied;
}
