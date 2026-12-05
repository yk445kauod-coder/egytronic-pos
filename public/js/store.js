// Local data on this device. Every record is kept as JSON in IndexedDB, so the till works fully
// offline with no server. Settings (device id, invoice counter, staff login limits, session) live in `meta`.
// The owner saves a backup file from here and can load it again.
import { newId, newDeviceCode, nextNumber, nextStamp } from './core/ids.js';
import { hashPin, verifyPin, validPin } from './core/auth.js';
import { PosError } from './core/money.js';
import { staffView, isLocked, recentFails, checkStaffInput, checkStaffChange, SESSION_MS } from './core/access.js';
import { buildBackup, parseBackup } from './core/backup.js';

const DB_NAME = 'egytronic-pos';
const DB_VERSION = 2;

export const state = {
  records: new Map(), // "entity/id" -> record (deleted ones kept as tombstones)
  meta: {},
  session: null, // { staff: {id, name, role, active}, expires_at }
};

let idb = null;
const listeners = new Set();

export function onChange(fn) {
  listeners.add(fn);
}

function emit(kind, extra) {
  for (const fn of listeners) fn(kind, extra);
}

function openIdb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('records')) db.createObjectStore('records', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'k' });
      // Version 1 had a sync queue ('outbox'); this build has no server, so it is dropped.
      if (db.objectStoreNames.contains('outbox')) db.deleteObjectStore('outbox');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function store(names, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = idb.transaction(names, mode);
    try {
      fn(t);
    } catch (e) {
      t.abort();
      reject(e);
      return;
    }
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('aborted'));
  });
}

function getAll(name) {
  return new Promise((resolve, reject) => {
    const r = idb.transaction(name).objectStore(name).getAll();
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export async function setMeta(k, v) {
  state.meta[k] = v;
  await store(['meta'], 'readwrite', (t) => t.objectStore('meta').put({ k, v }));
}

export async function init() {
  idb = await openIdb();
  for (const r of await getAll('records')) {
    const { key, ...rec } = r;
    state.records.set(key, rec);
  }
  for (const m of await getAll('meta')) state.meta[m.k] = m.v;
  if (!state.meta.device_id) await setMeta('device_id', crypto.randomUUID());
  if (!state.meta.device_code) await setMeta('device_code', newDeviceCode((n) => crypto.getRandomValues(new Uint8Array(n))));
  if (state.meta.counter === undefined) await setMeta('counter', 0);
  if (state.meta.login_fails === undefined) await setMeta('login_fails', {});
  const sess = state.meta.session || null;
  state.session = sess && sess.expires_at > Date.now() && sess.staff ? sess : null;
  if (!state.session && sess) await setMeta('session', null);
  window.addEventListener('online', () => emit('status'));
  window.addEventListener('offline', () => emit('status'));
}

// Base for any record: id, device, stamp. Fields in `fields` win.
export function make(entity, fields = {}) {
  const id = fields.id || newId(() => crypto.randomUUID());
  return { ...fields, entity, id, device_id: state.meta.device_id, updated_at: stamp(), deleted: 0 };
}

// Copy of a record with some fields changed and a fresh stamp.
export function edit(rec, patch) {
  return { ...rec, ...patch, device_id: state.meta.device_id, updated_at: stamp() };
}

// Copy of a record taken from a pure core function (which already set the stamp).
export function withDevice(rec) {
  return { ...rec, device_id: state.meta.device_id };
}

export function stamp() {
  const s = nextStamp(state.meta.last_stamp || 0, Date.now());
  state.meta.last_stamp = s;
  return s;
}

export function nextInvoiceNumber() {
  const n = nextNumber(state.meta.device_code, state.meta.counter || 0);
  state.meta.counter = n.seq;
  return n.number;
}

export function deviceCode() {
  return state.meta.device_code;
}

export function all(entity) {
  const out = [];
  for (const r of state.records.values()) if (r.entity === entity && !r.deleted) out.push(r);
  return out;
}

export function get(entity, id) {
  const r = state.records.get(`${entity}/${id}`);
  return r && !r.deleted ? r : null;
}

// Save a record on this device.
export async function save(rec) {
  const key = `${rec.entity}/${rec.id}`;
  const clean = { ...rec };
  delete clean.key;
  state.records.set(key, clean);
  await store(['records', 'meta'], 'readwrite', (t) => {
    t.objectStore('records').put({ key, ...clean });
    t.objectStore('meta').put({ k: 'last_stamp', v: state.meta.last_stamp || 0 });
    t.objectStore('meta').put({ k: 'counter', v: state.meta.counter || 0 });
  });
  emit('status');
}

// True before the first owner account exists.
export function setupNeeded() {
  return all('staff').length === 0;
}

// Active staff who can log in, by name.
export function staffList() {
  return all('staff').filter((s) => s.active).map(staffView).sort((a, b) => a.name.localeCompare(b.name));
}

// First-time setup: the owner account and the shop settings.
export async function setup(name, pin) {
  if (!setupNeeded()) throw new PosError('already_set_up');
  if (!validPin(pin)) throw new PosError('bad_pin');
  const who = checkStaffInput({ name, role: 'admin', pin }, { adding: true });
  const staff = make('staff', { id: newId(() => crypto.randomUUID()), name: who.name, role: 'admin', active: 1, pin_hash: await hashPin(pin) });
  await save(staff);
  await save(make('settings', { id: 'shop', name_en: 'Egytronic', name_ar: '', tax_inclusive: true }));
  return staff;
}

// Add or change a staff member (admin screen).
export async function saveStaff(id, form) {
  const cur = id ? get('staff', id) : null;
  if (id && !cur) throw new PosError('no_staff');
  const who = checkStaffInput(form, { adding: !cur });
  const active = form.active === undefined ? 1 : form.active ? 1 : 0;
  const otherAdmins = all('staff').filter((s) => s.active && s.role === 'admin' && s.id !== id).length;
  checkStaffChange(cur, { role: who.role, active }, otherAdmins);
  const fields = { name: who.name, role: who.role, active };
  if (form.pin) fields.pin_hash = await hashPin(form.pin);
  const rec = cur ? edit(cur, fields) : make('staff', { ...fields, id: newId(() => crypto.randomUUID()), pin_hash: fields.pin_hash });
  await save(rec);
  // Changing your own role or deactivating yourself ends the session.
  if (state.session && state.session.staff.id === rec.id && (!rec.active || rec.role !== state.session.staff.role)) {
    await logout(false);
  }
  return rec;
}

// PIN login on this device. Five wrong tries in 15 minutes lock the staff member for that window.
export async function login(staffId, pin) {
  const s = get('staff', staffId);
  if (!s || !s.active) throw new PosError('bad_login');
  const now = Date.now();
  const fails = { ...(state.meta.login_fails || {}) };
  if (isLocked(fails[staffId], now)) throw new PosError('too_many_attempts');
  if (typeof pin !== 'string' || !(await verifyPin(pin, s.pin_hash))) {
    fails[staffId] = [...recentFails(fails[staffId], now), now];
    await setMeta('login_fails', fails);
    throw new PosError('bad_login');
  }
  if (fails[staffId]) {
    delete fails[staffId];
    await setMeta('login_fails', fails);
  }
  state.session = { staff: staffView(s), expires_at: now + SESSION_MS };
  await setMeta('session', state.session);
  return state.session;
}

export async function logout(announce = true) {
  state.session = null;
  await setMeta('session', null);
  if (announce) emit('logout');
}

// Whole-device backup as JSON text (every record, tombstones included, plus the invoice counter).
export function exportBackup(now = Date.now()) {
  return JSON.stringify(buildBackup([...state.records.values()], { counter: state.meta.counter || 0, now }));
}

// Replace everything on this device with the records from a backup file. The owner must confirm first.
export async function importBackup(text) {
  const doc = parseBackup(text);
  const next = new Map();
  for (const r of doc.records) next.set(`${r.entity}/${r.id}`, r);
  const counter = Math.max(state.meta.counter || 0, doc.counter);
  const stampNow = doc.records.reduce((m, r) => Math.max(m, r.updated_at), state.meta.last_stamp || 0);
  await store(['records', 'meta'], 'readwrite', (t) => {
    const rs = t.objectStore('records');
    rs.clear();
    for (const [key, r] of next) rs.put({ key, ...r });
    t.objectStore('meta').put({ k: 'counter', v: counter });
    t.objectStore('meta').put({ k: 'last_stamp', v: stampNow });
    t.objectStore('meta').put({ k: 'session', v: null });
  });
  state.records = next;
  state.meta.counter = counter;
  state.meta.last_stamp = stampNow;
  state.session = null;
  state.meta.session = null;
  return { count: next.size };
}
