import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ROLES, LOGIN_MAX_FAILS, LOGIN_WINDOW_MS, recentFails, isLocked, staffView, checkStaffInput, checkStaffChange,
} from '../../public/js/core/access.js';

const MIN = 60 * 1000;

test('login: five wrong tries inside 15 minutes lock the staff member', () => {
  const now = 1_000_000_000;
  const fails = [now - 1 * MIN, now - 2 * MIN, now - 3 * MIN, now - 4 * MIN];
  assert.equal(LOGIN_MAX_FAILS, 5);
  assert.equal(LOGIN_WINDOW_MS, 15 * MIN);
  assert.equal(isLocked(fails, now), false);
  assert.equal(isLocked([...fails, now - 5 * MIN], now), true);
});

test('login: old failures fall out of the 15 minute window', () => {
  const now = 1_000_000_000;
  const old = [now - 16 * MIN, now - 17 * MIN, now - 18 * MIN, now - 19 * MIN, now - 20 * MIN];
  assert.equal(recentFails(old, now).length, 0);
  assert.equal(isLocked(old, now), false);
  assert.equal(recentFails(undefined, now).length, 0);
});

test('staff view never exposes the PIN hash', () => {
  const v = staffView({ id: 's1', name: 'Hana', role: 'cashier', active: 1, pin_hash: 'pbkdf2$x' });
  assert.deepEqual(v, { id: 's1', name: 'Hana', role: 'cashier', active: 1 });
  assert.equal(staffView({ id: 's2', name: 'Ali', role: 'waiter', active: 0 }).active, 0);
});

test('staff input: name, role and PIN rules', () => {
  assert.deepEqual(ROLES, ['admin', 'cashier', 'waiter']);
  assert.deepEqual(checkStaffInput({ name: '  Omar ', role: 'admin', pin: '1234' }, { adding: true }), { name: 'Omar', role: 'admin' });
  assert.throws(() => checkStaffInput({ name: '   ', role: 'admin', pin: '1234' }, { adding: true }), { code: 'bad_name' });
  assert.throws(() => checkStaffInput({ name: 'x'.repeat(61), role: 'admin', pin: '1234' }, { adding: true }), { code: 'bad_name' });
  assert.throws(() => checkStaffInput({ name: 'Omar', role: 'boss', pin: '1234' }, { adding: true }), { code: 'bad_role' });
  assert.throws(() => checkStaffInput({ name: 'Omar', role: 'cashier', pin: '12' }, { adding: true }), { code: 'bad_pin' });
  assert.throws(() => checkStaffInput({ name: 'Omar', role: 'cashier', pin: undefined }, { adding: true }), { code: 'bad_pin' });
});

test('staff input: PIN is optional when editing, but a wrong one is still refused', () => {
  assert.deepEqual(checkStaffInput({ name: 'Omar', role: 'cashier', pin: '' }, { adding: false }), { name: 'Omar', role: 'cashier' });
  assert.deepEqual(checkStaffInput({ name: 'Omar', role: 'cashier' }, { adding: false }), { name: 'Omar', role: 'cashier' });
  assert.throws(() => checkStaffInput({ name: 'Omar', role: 'cashier', pin: '1' }, { adding: false }), { code: 'bad_pin' });
});

test('staff change: the shop always keeps one active admin', () => {
  const admin = { role: 'admin', active: 1 };
  // Demoting or deactivating the only active admin is refused.
  assert.throws(() => checkStaffChange(admin, { role: 'cashier', active: 1 }, 0), { code: 'last_admin' });
  assert.throws(() => checkStaffChange(admin, { role: 'admin', active: 0 }, 0), { code: 'last_admin' });
  // Allowed when another active admin exists.
  assert.doesNotThrow(() => checkStaffChange(admin, { role: 'cashier', active: 1 }, 1));
  // Ordinary staff changes are fine.
  assert.doesNotThrow(() => checkStaffChange({ role: 'waiter', active: 1 }, { role: 'cashier', active: 0 }, 0));
  // New staff (no current record) are fine.
  assert.doesNotThrow(() => checkStaffChange(null, { role: 'admin', active: 1 }, 0));
});
