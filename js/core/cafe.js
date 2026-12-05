// Café and restaurant rules: modifiers (size, extras, no sugar), kitchen tickets and order status.
// Pure functions. They never change their inputs. Retail mode does not use this file.
import { PosError } from './money.js';

export const MODES = ['retail', 'cafe'];

// How many modifiers from one group a line may carry. "single" groups pick one option at most.
export const GROUP_KIND = { size: 'single', sugar: 'single', extra: 'multi', other: 'multi' };
export const GROUPS = Object.keys(GROUP_KIND);

export const TICKET_STATES = ['new', 'preparing', 'ready', 'served'];

export function modeOf(settings) {
  return settings?.mode === 'cafe' ? 'cafe' : 'retail';
}

// Table service is on by default in café mode. A café can turn it off for counter-only sales.
export function tableServiceOn(settings) {
  return modeOf(settings) === 'cafe' && settings?.table_service !== false;
}

// chosen: array of modifier records. allowed: array of modifier ids the product offers.
// Throws when a modifier is not offered, is repeated, or a single-choice group has two picks.
export function checkModifiers(chosen, allowed) {
  const offered = new Set(allowed || []);
  const seen = new Set();
  const perGroup = new Map();
  for (const m of chosen || []) {
    if (!m || !m.id || m.deleted) throw new PosError('bad_option');
    if (!offered.has(m.id) || seen.has(m.id)) throw new PosError('bad_option', { id: m.id });
    seen.add(m.id);
    const g = GROUP_KIND[m.group] ? m.group : 'other';
    perGroup.set(g, (perGroup.get(g) || 0) + 1);
    if (GROUP_KIND[g] === 'single' && perGroup.get(g) > 1) throw new PosError('bad_option', { group: g });
  }
  return true;
}

// Final unit price in piasters: base price plus every chosen price change. Never below zero.
export function unitPriceWith(basePrice, chosen) {
  if (!Number.isSafeInteger(basePrice) || basePrice < 0) throw new PosError('bad_price');
  let total = basePrice;
  for (const m of chosen || []) {
    const d = Number(m.price_delta || 0);
    if (!Number.isSafeInteger(d)) throw new PosError('bad_price');
    total += d;
  }
  if (total < 0) throw new PosError('bad_price');
  return total;
}

// Same product with the same choices on one bill counts as one line. Keys are sorted ids.
export function modKey(mods) {
  return (mods || []).map((m) => m.id).sort().join(',');
}

// Lines that have not gone to the kitchen yet.
export function unsentLines(lines) {
  return (lines || []).filter((l) => !l.deleted && !l.paid && !l.sent_ticket_id);
}

// Build a kitchen ticket from lines. label is the table name or "Counter".
export function buildTicket({ lines, label, table_id = null, tab_id = null, staff_name = '', ticket_no, now }) {
  const items = (lines || []).filter((l) => !l.deleted && Number(l.qty) > 0).map((l) => ({
    line_id: l.id,
    product_id: l.product_id,
    name_ar: l.name_ar || '',
    name_en: l.name_en || '',
    qty: Number(l.qty),
    mods: (l.mods || []).map((m) => ({ name_ar: m.name_ar || '', name_en: m.name_en || '' })),
  }));
  if (items.length === 0) throw new PosError('empty_ticket');
  if (!Number.isSafeInteger(ticket_no) || ticket_no < 1) throw new PosError('bad_ticket_no');
  return { ticket_no, label: String(label || ''), table_id, tab_id, staff_name, status: 'new', items, created_at: now };
}

// Moves a ticket one step on: new -> preparing -> ready -> served.
export function nextTicketStatus(status) {
  const i = TICKET_STATES.indexOf(status);
  if (i < 0) throw new PosError('bad_status');
  if (i === TICKET_STATES.length - 1) throw new PosError('already_served');
  return TICKET_STATES[i + 1];
}

// Order status for a bill: the least advanced ticket decides. No tickets gives null (not sent yet).
export function orderStatus(tickets) {
  const live = (tickets || []).filter((t) => !t.deleted);
  if (live.length === 0) return null;
  let low = TICKET_STATES.length - 1;
  for (const t of live) {
    const i = TICKET_STATES.indexOf(t.status);
    if (i < 0) throw new PosError('bad_status');
    if (i < low) low = i;
  }
  return TICKET_STATES[low];
}

// Plain text version of a ticket, used for the printed kitchen slip and in tests.
export function ticketText(ticket, lang = 'en') {
  const head = `#${ticket.ticket_no} ${ticket.label}`.trim();
  const rows = ticket.items.map((it) => {
    const name = lang === 'ar' && it.name_ar ? it.name_ar : it.name_en || it.name_ar;
    const mods = (it.mods || []).map((m) => (lang === 'ar' && m.name_ar ? m.name_ar : m.name_en || m.name_ar)).filter(Boolean);
    return `${it.qty} x ${name}${mods.length ? ` (${mods.join(', ')})` : ''}`;
  });
  return [head, ...rows].join('\n');
}
