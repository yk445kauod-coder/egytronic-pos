import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  modeOf, tableServiceOn, checkModifiers, unitPriceWith, modKey, unsentLines,
  buildTicket, nextTicketStatus, orderStatus, ticketText,
} from '../../public/js/core/cafe.js';
import { PosError } from '../../public/js/core/money.js';

const LARGE = { id: 'm_large', group: 'size', price_delta: 1000, name_en: 'Large', name_ar: 'كبير' };
const SMALL = { id: 'm_small', group: 'size', price_delta: 0, name_en: 'Small', name_ar: 'صغير' };
const SHOT = { id: 'm_shot', group: 'extra', price_delta: 700, name_en: 'Extra shot', name_ar: 'شوت زيادة' };
const NOSUGAR = { id: 'm_ns', group: 'sugar', price_delta: 0, name_en: 'No sugar', name_ar: 'من غير سكر' };
const ALLOWED = ['m_large', 'm_small', 'm_shot', 'm_ns'];

test('mode defaults to retail and café turns on table service unless switched off', () => {
  assert.equal(modeOf(undefined), 'retail');
  assert.equal(modeOf({ tax_inclusive: true }), 'retail');
  assert.equal(modeOf({ mode: 'cafe' }), 'cafe');
  assert.equal(modeOf({ mode: 'weird' }), 'retail');
  assert.equal(tableServiceOn({ mode: 'retail' }), false);
  assert.equal(tableServiceOn({ mode: 'cafe' }), true);
  assert.equal(tableServiceOn({ mode: 'cafe', table_service: false }), false);
});

test('checkModifiers accepts one size, extras and no sugar together', () => {
  assert.equal(checkModifiers([LARGE, SHOT, NOSUGAR], ALLOWED), true);
  assert.equal(checkModifiers([], ALLOWED), true);
});

test('checkModifiers refuses two sizes on one line', () => {
  assert.throws(() => checkModifiers([LARGE, SMALL], ALLOWED), (e) => e instanceof PosError && e.code === 'bad_option');
});

test('checkModifiers refuses options the product does not offer and repeated options', () => {
  assert.throws(() => checkModifiers([SHOT], ['m_large']), (e) => e.code === 'bad_option');
  assert.throws(() => checkModifiers([SHOT, SHOT], ALLOWED), (e) => e.code === 'bad_option');
  assert.throws(() => checkModifiers([{ group: 'extra' }], ALLOWED), (e) => e.code === 'bad_option');
});

test('extra shots can be repeated across different modifiers but not the same one twice', () => {
  const shot2 = { id: 'm_shot2', group: 'extra', price_delta: 500 };
  assert.equal(checkModifiers([SHOT, shot2], [...ALLOWED, 'm_shot2']), true);
});

test('unit price adds every price change to the base price', () => {
  assert.equal(unitPriceWith(3000, []), 3000);
  assert.equal(unitPriceWith(3000, [LARGE, SHOT, NOSUGAR]), 3000 + 1000 + 700);
  assert.equal(unitPriceWith(3000, [{ price_delta: -500 }]), 2500);
});

test('unit price never goes below zero or uses fractions', () => {
  assert.throws(() => unitPriceWith(100, [{ price_delta: -500 }]), (e) => e.code === 'bad_price');
  assert.throws(() => unitPriceWith(10.5, []), (e) => e.code === 'bad_price');
  assert.throws(() => unitPriceWith(100, [{ price_delta: 1.5 }]), (e) => e.code === 'bad_price');
});

test('modKey is the same for the same choices in any order', () => {
  assert.equal(modKey([LARGE, SHOT]), modKey([SHOT, LARGE]));
  assert.equal(modKey([]), '');
  assert.notEqual(modKey([LARGE]), modKey([LARGE, SHOT]));
});

test('unsent lines skip lines already sent, paid or deleted', () => {
  const lines = [
    { id: 'a', qty: 1 },
    { id: 'b', qty: 1, sent_ticket_id: 'T1' },
    { id: 'c', qty: 1, paid: 1 },
    { id: 'd', qty: 1, deleted: 1 },
  ];
  assert.deepEqual(unsentLines(lines).map((l) => l.id), ['a']);
});

test('buildTicket copies item names, quantities and choices', () => {
  const ticket = buildTicket({
    lines: [
      { id: 'L1', product_id: 'P1', name_ar: 'لاتيه', name_en: 'Latte', qty: 2, mods: [LARGE, NOSUGAR] },
      { id: 'L2', product_id: 'P2', name_ar: 'كروسان', name_en: 'Croissant', qty: 1, mods: [] },
    ],
    label: 'Table 4', table_id: 'T4', tab_id: 'TAB1', staff_name: 'Mona', ticket_no: 7, now: 1000,
  });
  assert.equal(ticket.status, 'new');
  assert.equal(ticket.ticket_no, 7);
  assert.equal(ticket.items.length, 2);
  assert.equal(ticket.items[0].qty, 2);
  assert.equal(ticket.items[0].line_id, 'L1');
  assert.deepEqual(ticket.items[0].mods.map((m) => m.name_en), ['Large', 'No sugar']);
  assert.equal(ticket.created_at, 1000);
});

test('buildTicket refuses an empty order and a bad ticket number', () => {
  assert.throws(() => buildTicket({ lines: [], label: 'x', ticket_no: 1, now: 1 }), (e) => e.code === 'empty_ticket');
  assert.throws(() => buildTicket({ lines: [{ id: 'a', qty: 1 }], label: 'x', ticket_no: 0, now: 1 }), (e) => e.code === 'bad_ticket_no');
});

test('ticket status moves new, preparing, ready, served and stops at served', () => {
  assert.equal(nextTicketStatus('new'), 'preparing');
  assert.equal(nextTicketStatus('preparing'), 'ready');
  assert.equal(nextTicketStatus('ready'), 'served');
  assert.throws(() => nextTicketStatus('served'), (e) => e.code === 'already_served');
  assert.throws(() => nextTicketStatus('cooked'), (e) => e.code === 'bad_status');
});

test('order status follows the least advanced ticket and is null before anything is sent', () => {
  assert.equal(orderStatus([]), null);
  assert.equal(orderStatus([{ status: 'served' }, { status: 'served' }]), 'served');
  assert.equal(orderStatus([{ status: 'served' }, { status: 'ready' }]), 'ready');
  assert.equal(orderStatus([{ status: 'ready' }, { status: 'preparing' }]), 'preparing');
  assert.equal(orderStatus([{ status: 'new' }, { status: 'served' }]), 'new');
  assert.equal(orderStatus([{ status: 'served' }, { status: 'served', deleted: 1 }]), 'served');
  assert.throws(() => orderStatus([{ status: 'lost' }]), (e) => e.code === 'bad_status');
});

test('a café order runs from options price to kitchen ticket to served, line by line', () => {
  const lines = [];
  const add = (id, base, pick, qty) => {
    checkModifiers(pick, ALLOWED);
    lines.push({ id, product_id: 'P' + id, name_en: 'Latte', name_ar: 'لاتيه', qty, mods: pick, price: unitPriceWith(base, pick) });
  };
  add('a', 3000, [LARGE, NOSUGAR], 2);
  add('b', 3000, [], 1);
  assert.equal(lines[0].price, 4000);
  assert.equal(unsentLines(lines).length, 2);
  const ticket = buildTicket({ lines: unsentLines(lines), label: 'Counter', ticket_no: 1, now: 5 });
  for (const l of lines) l.sent_ticket_id = 'K1';
  assert.equal(unsentLines(lines).length, 0);
  assert.equal(orderStatus([ticket]), 'new');
  ticket.status = nextTicketStatus(nextTicketStatus(nextTicketStatus(ticket.status)));
  assert.equal(orderStatus([ticket]), 'served');
});

test('ticket text lists quantity, name and choices in the chosen language', () => {
  const ticket = buildTicket({
    lines: [{ id: 'L1', name_ar: 'لاتيه', name_en: 'Latte', qty: 2, mods: [LARGE, NOSUGAR] }],
    label: 'Table 4', ticket_no: 3, now: 1,
  });
  assert.equal(ticketText(ticket, 'en'), '#3 Table 4\n2 x Latte (Large, No sugar)');
  assert.equal(ticketText(ticket, 'ar'), '#3 Table 4\n2 x لاتيه (كبير, من غير سكر)');
});
