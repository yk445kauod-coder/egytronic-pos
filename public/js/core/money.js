// Money and tax rules. All amounts are whole piasters (1 EGP = 100 piasters).
// Rates and discount percentages are basis points (1400 = 14%, 1000 = 10%).
// Rounding is half-up on whole piasters. Used by the browser, the Worker and the tests.

export const BPS = 10000;

export class PosError extends Error {
  constructor(code, detail) {
    super(code);
    this.code = code;
    this.detail = detail || null;
  }
}

function isInt(v) {
  return Number.isSafeInteger(v);
}

// Round half-up of a / b for non-negative integers.
export function roundDiv(a, b) {
  if (!isInt(a) || !isInt(b) || b <= 0 || a < 0) throw new PosError('bad_amount', { a, b });
  return Math.floor((2 * a + b) / (2 * b));
}

export function pctOf(amount, bps) {
  return roundDiv(amount * bps, BPS);
}

function checkDiscount(d) {
  if (!d) return null;
  if (d.type !== 'pct' && d.type !== 'fixed') throw new PosError('bad_discount');
  if (!isInt(d.value) || d.value < 0) throw new PosError('bad_discount');
  if (d.type === 'pct' && d.value > BPS) throw new PosError('bad_discount');
  return d.value > 0 ? d : null;
}

// Share `total` across `weights` so the shares add up exactly (largest remainder).
export function allocate(total, weights) {
  if (!isInt(total) || total < 0) throw new PosError('bad_amount');
  const T = BigInt(total);
  const W = weights.map((w) => BigInt(w));
  const S = W.reduce((a, b) => a + b, 0n);
  if (S === 0n || T === 0n) return weights.map(() => 0);
  const shares = W.map((w) => (T * w) / S);
  let rem = T - shares.reduce((a, b) => a + b, 0n);
  const order = W.map((w, i) => ({ i, r: (T * w) % S }))
    .sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  for (let k = 0; rem > 0n; k++, rem--) shares[order[k].i] += 1n;
  return shares.map(Number);
}

// lines: [{ qty, unit_price, tax_rate (bps), discount: {type,value} | null }]
// opts: { taxInclusive: bool, invoiceDiscount: {type,value} | null }
// Line discounts apply first, then the invoice discount is shared over the lines.
// Tax is computed on the discounted amount. Inclusive prices already contain tax.
export function calcInvoice(lines, opts = {}) {
  const taxInclusive = opts.taxInclusive !== false;
  const invDisc = checkDiscount(opts.invoiceDiscount);
  const rows = lines.map((l, index) => {
    if (!isInt(l.qty) || l.qty <= 0) throw new PosError('bad_qty', { index });
    if (!isInt(l.unit_price) || l.unit_price < 0) throw new PosError('bad_price', { index });
    const rate = l.tax_rate ?? 0;
    if (!isInt(rate) || rate < 0 || rate > BPS) throw new PosError('bad_tax_rate', { index });
    const gross = l.unit_price * l.qty;
    const d = checkDiscount(l.discount);
    let lineDisc = 0;
    if (d) lineDisc = d.type === 'pct' ? Math.min(gross, pctOf(gross, d.value)) : Math.min(gross, d.value);
    return { index, qty: l.qty, unit_price: l.unit_price, tax_rate: rate, gross, lineDisc, afterLine: gross - lineDisc };
  });
  const sumAfter = rows.reduce((a, r) => a + r.afterLine, 0);
  let invoiceDiscount = 0;
  if (invDisc) {
    invoiceDiscount = invDisc.type === 'pct' ? Math.min(sumAfter, pctOf(sumAfter, invDisc.value)) : Math.min(sumAfter, invDisc.value);
  }
  const shares = allocate(invoiceDiscount, rows.map((r) => r.afterLine));
  let subtotal = 0, lineDiscount = 0, tax = 0, taxable = 0, total = 0;
  const out = rows.map((r, i) => {
    const net = r.afterLine - shares[i];
    let lineTax, base, lineTotal;
    if (taxInclusive) {
      base = roundDiv(net * BPS, BPS + r.tax_rate);
      lineTax = net - base;
      lineTotal = net;
    } else {
      base = net;
      lineTax = pctOf(net, r.tax_rate);
      lineTotal = net + lineTax;
    }
    subtotal += r.gross;
    lineDiscount += r.lineDisc;
    tax += lineTax;
    taxable += base;
    total += lineTotal;
    return { index: r.index, qty: r.qty, unit_price: r.unit_price, tax_rate: r.tax_rate, gross: r.gross,
      line_discount: r.lineDisc, invoice_discount_share: shares[i], net, base, tax: lineTax, total: lineTotal };
  });
  return {
    lines: out,
    subtotal,
    line_discount: lineDiscount,
    invoice_discount: invoiceDiscount,
    taxable,
    tax,
    total,
    tax_inclusive: taxInclusive,
  };
}

// Payment settlement. cardAmount is paid by card. The rest is cash.
// Cash tendered must cover the rest. Change is only given back in cash.
export function settle({ total, cardAmount = 0, cashTendered = 0 }) {
  if (!isInt(total) || total < 0) throw new PosError('bad_amount');
  if (!isInt(cardAmount) || cardAmount < 0) throw new PosError('bad_amount');
  if (!isInt(cashTendered) || cashTendered < 0) throw new PosError('bad_amount');
  if (cardAmount > total) throw new PosError('card_over_total');
  const due = total - cardAmount;
  if (cashTendered < due) throw new PosError('cash_short', { due, cashTendered });
  return { cash_applied: due, change: cashTendered - due, card_applied: cardAmount };
}

// Refund quote for an invoice. invoiceLines are calcInvoice line results (with qty and total).
// alreadyRefunded: [{ index, qty, amount }] from earlier refund records.
// requested: [{ index, qty }]. The last refund of a line takes the exact remainder.
export function refundQuote(invoiceLines, alreadyRefunded, requested) {
  const byIndex = new Map(invoiceLines.map((l) => [l.index, l]));
  const done = new Map();
  for (const r of alreadyRefunded) {
    const cur = done.get(r.index) || { qty: 0, amount: 0 };
    cur.qty += r.qty;
    cur.amount += r.amount;
    done.set(r.index, cur);
  }
  const items = [];
  let amount = 0;
  const seen = new Set();
  for (const req of requested) {
    const line = byIndex.get(req.index);
    if (!line) throw new PosError('bad_line', { index: req.index });
    if (seen.has(req.index)) throw new PosError('duplicate_line', { index: req.index });
    seen.add(req.index);
    if (!isInt(req.qty) || req.qty <= 0) throw new PosError('bad_qty', { index: req.index });
    const prev = done.get(req.index) || { qty: 0, amount: 0 };
    const remaining = line.qty - prev.qty;
    if (req.qty > remaining) throw new PosError('over_refund', { index: req.index, remaining });
    const lineLeft = line.total - prev.amount;
    const part = req.qty === remaining ? lineLeft : roundDiv(line.total * req.qty, line.qty);
    items.push({ index: req.index, qty: req.qty, amount: part });
    amount += part;
  }
  return { items, amount };
}

// Sum a refund history per line index (used to know what is still refundable).
export function refundedByLine(refunds) {
  const map = new Map();
  for (const rf of refunds) {
    for (const it of rf.items || []) {
      const cur = map.get(it.index) || { index: it.index, qty: 0, amount: 0 };
      cur.qty += it.qty;
      cur.amount += it.amount;
      map.set(it.index, cur);
    }
  }
  return [...map.values()];
}
