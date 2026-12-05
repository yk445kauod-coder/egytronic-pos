// Staff rules that run on the device: login attempt limit, who may be saved, and what the screen may see.
import { PosError } from './money.js';
import { validPin } from './auth.js';

export const ROLES = ['admin', 'cashier', 'waiter'];
export const LOGIN_MAX_FAILS = 5;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const SESSION_MS = 30 * 24 * 3600 * 1000;

// Failed login times (ms) that still count inside the window.
export function recentFails(times, now) {
  return (times || []).filter((t) => t > now - LOGIN_WINDOW_MS);
}

export function isLocked(times, now) {
  return recentFails(times, now).length >= LOGIN_MAX_FAILS;
}

// The part of a staff record the screens may show (never the PIN hash).
export function staffView(s) {
  return { id: s.id, name: s.name, role: s.role, active: s.active ? 1 : 0 };
}

// Checks a staff form before saving. The PIN is optional when editing, required when adding.
export function checkStaffInput({ name, role, pin }, { adding }) {
  const n = String(name ?? '').trim();
  if (!n || n.length > 60) throw new PosError('bad_name');
  if (!ROLES.includes(role)) throw new PosError('bad_role');
  if (adding || (pin !== undefined && pin !== '')) {
    if (!validPin(pin)) throw new PosError('bad_pin');
  }
  return { name: n, role };
}

// Refuses a change that would leave the shop without an active admin.
// `otherActiveAdmins` counts the active admins other than this staff member.
export function checkStaffChange(cur, next, otherActiveAdmins) {
  const wasAdmin = !!cur && cur.role === 'admin' && !!cur.active;
  const stillAdmin = next.role === 'admin' && !!next.active;
  if (wasAdmin && !stillAdmin && otherActiveAdmins < 1) throw new PosError('last_admin');
}
