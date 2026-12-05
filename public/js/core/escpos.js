// ESC/POS bytes for thermal receipt printers. One builder for every transport (USB, Bluetooth, the
// Wi-Fi or Ethernet bridge), so the bytes are built once and tested here. Pure: no browser APIs.
// Text goes out as printable ASCII. Any other character (Arabic letters, symbols) becomes "?" because
// the Arabic code page of the printer is not set up by this build.
import { receiptModel } from './receipt.js';

export const WIDTH = 48; // characters per line on an 80 mm roll in the default font

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

export const CMD = {
  init: [ESC, 0x40], // ESC @: reset the printer
  bold: (on) => [ESC, 0x45, on ? 1 : 0], // ESC E n
  align: (a) => [ESC, 0x61, { left: 0, center: 1, right: 2 }[a] ?? 0], // ESC a n
  big: (on) => [GS, 0x21, on ? 0x11 : 0x00], // GS ! n: double width and height
  feed: (n) => [ESC, 0x64, Math.max(0, Math.min(255, Number(n) | 0))], // ESC d n: feed n lines
  cut: [GS, 0x56, 0x42, 0x00], // GS V 66 0: feed a little, then partial cut
  // ESC p m t1 t2: pulse the cash drawer. m picks pin 2 (0) or pin 5 (1); t1 and t2 are in 2 ms units,
  // so the pulse is 50 ms on and 500 ms off.
  drawer: (pin = 2) => [ESC, 0x70, pin === 5 ? 1 : 0, 25, 250],
};

// Characters that can be printed as plain ASCII. Everything else becomes "?".
export function encodeText(s) {
  const out = [];
  for (const ch of String(s ?? '')) {
    const c = ch.codePointAt(0);
    out.push(c >= 0x20 && c <= 0x7e ? c : 0x3f);
  }
  return out;
}

// A label on the left and an amount on the right. When both do not fit on one line, the amount
// goes on the line below, so nothing is cut off.
export function pairLines(left, right, width = WIDTH) {
  const l = String(left ?? '');
  const r = String(right ?? '');
  if (l.length + r.length + 1 <= width) return [l + ' '.repeat(width - l.length - r.length) + r];
  return [l, ' '.repeat(Math.max(0, width - r.length)) + r];
}

export class EscPos {
  constructor() {
    this.out = [...CMD.init];
  }

  raw(list) {
    for (const b of list) this.out.push(b);
    return this;
  }

  text(s) {
    return this.raw(encodeText(s));
  }

  line(s = '') {
    return this.text(s).raw([LF]);
  }

  rule() {
    return this.line('-'.repeat(WIDTH));
  }

  pair(left, right) {
    for (const l of pairLines(left, right)) this.line(l);
    return this;
  }

  bold(on = true) {
    return this.raw(CMD.bold(on));
  }

  align(a) {
    return this.raw(CMD.align(a));
  }

  big(on = true) {
    return this.raw(CMD.big(on));
  }

  feed(n = 1) {
    return this.raw(CMD.feed(n));
  }

  cut() {
    return this.raw(CMD.cut);
  }

  drawer(pin = 2) {
    return this.raw(CMD.drawer(pin));
  }

  toBytes() {
    return Uint8Array.from(this.out);
  }
}

// Only the cash-drawer command (after a reset), for the drawer test button.
export function drawerBytes(pin = 2) {
  return new EscPos().drawer(pin).toBytes();
}

// A short page that shows the printer's width, bold, alignment and the cut.
export function testPageBytes(shopName = 'Egytronic POS', when = '') {
  return new EscPos()
    .align('center').bold(true).line('TEST PAGE').bold(false).line(shopName)
    .align('left').line('Plain text: ABC abc 0123456789')
    .bold(true).line('Bold text').bold(false)
    .align('center').line('Centered text')
    .align('right').line('Right aligned')
    .align('left')
    .rule()
    .line(`Line width: ${WIDTH} characters`)
    .line(when)
    .feed(3)
    .cut()
    .toBytes();
}

// The 80 mm receipt for one invoice, in English (printable ASCII). opts.drawer also pulses the drawer
// before the slip prints (used for cash sales when the owner asks for it).
export function receiptBytes(inv, shop = {}, opts = {}) {
  const m = receiptModel(inv, shop, 'en', 'Egytronic POS');
  const L = m.labels;
  const p = new EscPos();
  if (opts.drawer) p.drawer(2);
  p.align('center').bold(true).line(m.shopName).bold(false);
  if (m.address) p.line(m.address);
  if (m.taxNo) p.line(`${L.taxNo}: ${m.taxNo}`);
  p.align('left').line(`${L.number}: ${m.number}`);
  if (m.date || m.cashier) p.line(`${m.date} ${m.cashier}`.trim());
  if (m.voided) p.align('center').bold(true).line(L.voided).bold(false).align('left');
  p.rule();
  for (const r of m.rows) p.pair(`${r.qty} x ${r.name}`, r.total);
  p.rule();
  p.pair(L.subtotal, m.subtotal);
  if (m.discount) p.pair(L.discounts, `-${m.discount}`);
  p.pair(L.tax, m.tax);
  p.bold(true).pair(L.total, `${m.total} ${L.cur}`).bold(false);
  for (const pay of m.payments) p.pair(pay.label, pay.amount);
  if (m.change) p.pair(L.change, m.change);
  p.rule();
  p.align('center').line(L.thanks);
  p.feed(3).cut();
  return p.toBytes();
}
