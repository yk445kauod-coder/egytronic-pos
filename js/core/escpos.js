// ESC/POS bytes for thermal receipt printers. One builder for every transport (USB, Bluetooth, the
// Wi-Fi or Ethernet bridge), so the bytes are built once and tested here. Pure: no browser APIs.
// Plain text goes out as printable ASCII, and any other character becomes "?". Lines with Arabic
// (and, when the setting asks, every line) are drawn in the browser as bit images and sent with GS v 0
// (see core/raster.js and js/raster-canvas.js). The cut and the cash drawer pulse are plain commands.
import { receiptModel } from './receipt.js';
import { hasArabic, rasterBytes } from './raster.js';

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

  // A bit image from {width, height, bits}, printed at the current position.
  image(img) {
    return this.raw(rasterBytes(img.width, img.height, img.bits));
  }

  toBytes() {
    return Uint8Array.from(this.out);
  }
}

// Only the cash-drawer command (after a reset), for the drawer test button.
export function drawerBytes(pin = 2) {
  return new EscPos().drawer(pin).toBytes();
}

// A slip as a list of steps before it becomes bytes. A line or a pair remembers its alignment and bold
// at the moment it was added, so the same step can be printed as text or drawn as a picture.
class Slip {
  constructor(cols) {
    this.cols = cols;
    this.steps = [];
    this.st = { align: 'left', bold: false };
  }

  cmd(bytes) {
    this.steps.push({ k: 'cmd', bytes: [...bytes] });
    return this;
  }

  align(a) {
    this.st.align = a;
    return this.cmd(CMD.align(a));
  }

  bold(on = true) {
    this.st.bold = !!on;
    return this.cmd(CMD.bold(on));
  }

  line(s = '') {
    this.steps.push({ k: 'line', s: String(s ?? ''), align: this.st.align, bold: this.st.bold });
    return this;
  }

  pair(l, r) {
    this.steps.push({ k: 'pair', l: String(l ?? ''), r: String(r ?? ''), bold: this.st.bold, cols: this.cols });
    return this;
  }

  rule() {
    return this.line('-'.repeat(this.cols));
  }
}

// Which steps are drawn as pictures. "auto": the lines with Arabic. "raster": every printed line.
// "text": none. Returns the step numbers.
export function rasterTargets(steps, mode = 'auto') {
  if (mode === 'text') return [];
  const out = [];
  steps.forEach((st, i) => {
    if (st.k !== 'line' && st.k !== 'pair') return;
    const text = st.k === 'line' ? st.s : `${st.l} ${st.r}`;
    if (!text.trim()) return;
    if (mode === 'raster' || hasArabic(text)) out.push(i);
  });
  return out;
}

// Steps to bytes. images maps a step number to {width, height, bits}; those steps are printed as
// pictures, every other step as text. Without images the slip is plain text.
export function slipBytes(steps, images = {}) {
  const p = new EscPos();
  steps.forEach((st, i) => {
    if (st.k === 'cmd') p.raw(st.bytes);
    else if (images[i]) p.image(images[i]);
    else if (st.k === 'line') p.line(st.s);
    else for (const l of pairLines(st.l, st.r, st.cols)) p.line(l);
  });
  return p.toBytes();
}

// A short page that shows the printer's width, bold, alignment, an Arabic line and the cut.
export function testPageSteps(shopName = 'Egytronic POS', when = '', cols = WIDTH) {
  return new Slip(cols)
    .align('center').bold(true).line('TEST PAGE').bold(false).line(shopName)
    .align('left').line('Plain text: ABC abc 0123456789')
    .line('Arabic text: كوب لاتيه 12')
    .bold(true).line('Bold text').bold(false)
    .align('center').line('Centered text')
    .align('right').line('Right aligned')
    .align('left')
    .rule()
    .line(`Line width: ${cols} characters`)
    .line(when)
    .cmd(CMD.feed(3))
    .cmd(CMD.cut)
    .steps;
}

export function testPageBytes(shopName = 'Egytronic POS', when = '', cols = WIDTH, images = null) {
  return slipBytes(testPageSteps(shopName, when, cols), images || {});
}

// The 80 mm receipt (or 58 mm when cols is 32) for one invoice, in English. opts.drawer also pulses the
// drawer before the slip prints (used for cash sales when the owner asks for it).
export function receiptSteps(inv, shop = {}, opts = {}) {
  const cols = opts.cols || WIDTH;
  const m = receiptModel(inv, shop, 'en', 'Egytronic POS');
  const L = m.labels;
  const s = new Slip(cols);
  if (opts.drawer) s.cmd(CMD.drawer(2));
  s.align('center').bold(true).line(m.shopName).bold(false);
  if (m.address) s.line(m.address);
  if (m.taxNo) s.line(`${L.taxNo}: ${m.taxNo}`);
  s.align('left').line(`${L.number}: ${m.number}`);
  if (m.date || m.cashier) s.line(`${m.date} ${m.cashier}`.trim());
  if (m.voided) s.align('center').bold(true).line(L.voided).bold(false).align('left');
  s.rule();
  for (const r of m.rows) s.pair(`${r.qty} x ${r.name}`, r.total);
  s.rule();
  s.pair(L.subtotal, m.subtotal);
  if (m.discount) s.pair(L.discounts, `-${m.discount}`);
  s.pair(L.tax, m.tax);
  s.bold(true).pair(L.total, `${m.total} ${L.cur}`).bold(false);
  for (const pay of m.payments) s.pair(pay.label, pay.amount);
  if (m.change) s.pair(L.change, m.change);
  s.rule();
  s.align('center').line(L.thanks);
  s.cmd(CMD.feed(3)).cmd(CMD.cut);
  return s.steps;
}

// Plain-text receipt bytes (images omitted), the same bytes as before the picture path was added.
export function receiptBytes(inv, shop = {}, opts = {}, images = null) {
  return slipBytes(receiptSteps(inv, shop, opts), images || {});
}
