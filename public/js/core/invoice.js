// Invoice pricing and checks shared by the till (to show totals) and the Worker (to refuse
// records whose totals do not match their lines). Also business dates and the reports summary.
import { calcInvoice, PosError } from './money.js';
import { NUMBER_RE } from './ids.js';

export const TIMEZONE = 'Africa/Cairo';

// Business day (YYYY-MM-DD) in Cairo time, used for daily totals and reports.
export function businessDate(ts) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(ts));
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

// Turn the cart or tab lines into the stored line snapshot, with the computed amounts.
// input line: { product_id, name_ar, name_en, unit_price, qty, tax_rate, discount }
export function priceLines(inputLines, settings) {
  const calc = calcInvoice(inputLines, {
    taxInclusive: settings.tax_inclusive !== false,
    invoiceDiscount: settings.invoice_discount || null,
  });
  const lines = inputLines.map((l, i) => {
    const c = calc.lines[i];
    return {
      index: i,
      product_id: l.product_id,
      name_ar: l.name_ar || '',
      name_en: l.name_en || '',
      unit_price: l.unit_price,
      qty: l.qty,
      tax_rate: l.tax_rate ?? 0,
      discount: l.discount || null,
      gross: c.gross,
      line_discount: c.line_discount,
      invoice_discount_share: c.invoice_discount_share,
      net: c.net,
      base: c.base,
      tax: c.tax,
      total: c.total,
    };
  });
  return {
    lines,
    invoice_discount: normalizeDiscount(settings.invoice_discount),
    tax_inclusive: calc.tax_inclusive,
    subtotal: calc.subtotal,
    line_discount: calc.line_discount,
    discount_total: calc.line_discount + calc.invoice_discount,
    taxable: calc.taxable,
    tax: calc.tax,
    total: calc.total,
  };
}

function normalizeDiscount(d) {
  return d && d.value ? { type: d.type, value: d.value } : null;
}

// Check a stored invoice record against its own lines and its own tax mode and discount.
// Throws PosError on any mismatch.
export function verifyInvoice(inv) {
  if (!NUMBER_RE.test(inv.number || '')) throw new PosError('bad_number');
  if (!inv.number.startsWith(`${inv.device_code}-`)) throw new PosError('number_device_mismatch');
  if (!Number.isSafeInteger(inv.created_at)) throw new PosError('bad_created_at');
  if (inv.business_date !== businessDate(inv.created_at)) throw new PosError('bad_business_date');
  if (!Array.isArray(inv.lines) || inv.lines.length === 0) throw new PosError('no_lines');
  const priced = priceLines(inv.lines.map(stripComputed), {
    tax_inclusive: inv.tax_inclusive,
    invoice_discount: inv.invoice_discount,
  });
  for (const k of ['subtotal', 'line_discount', 'discount_total', 'taxable', 'tax', 'total']) {
    if (priced[k] !== inv[k]) throw new PosError('total_mismatch', { field: k });
  }
  for (const p of inv.payments || []) {
    if (!['cash', 'card'].includes(p.method) || !Number.isSafeInteger(p.amount) || p.amount < 0) throw new PosError('bad_payment');
  }
  if (inv.status === 'paid') {
    const paid = (inv.payments || []).reduce((a, p) => a + p.amount, 0);
    if (paid !== inv.total) throw new PosError('payment_mismatch');
  }
  if (inv.status !== 'paid' && inv.status !== 'voided') throw new PosError('bad_status');
  return true;
}

function stripComputed(l) {
  return {
    product_id: l.product_id, name_ar: l.name_ar, name_en: l.name_en, unit_price: l.unit_price,
    qty: l.qty, tax_rate: l.tax_rate, discount: l.discount,
  };
}

// Invoice-level report figures from invoices and refunds (see summarize).
// A voided invoice counts for nothing. Refunds count on their own business day.
export function summarize(invoices, refunds, range = {}) {
  const inRange = (day) => (!range.from || day >= range.from) && (!range.to || day <= range.to);
  const days = new Map();
  const items = new Map();
  const pay = { cash: { sales: 0, refunds: 0 }, card: { sales: 0, refunds: 0 } };
  const totals = { invoices: 0, gross: 0, refunds: 0, net: 0, tax: 0, discount: 0 };
  const day = (d) => {
    if (!days.has(d)) days.set(d, { day: d, invoices: 0, gross: 0, refunds: 0, net: 0 });
    return days.get(d);
  };
  for (const inv of invoices) {
    if (inv.deleted || inv.status === 'voided' || !inRange(inv.business_date)) continue;
    const d = day(inv.business_date);
    d.invoices += 1;
    d.gross += inv.total;
    d.net += inv.total;
    totals.invoices += 1;
    totals.gross += inv.total;
    totals.tax += inv.tax;
    totals.discount += inv.discount_total || 0;
    for (const p of inv.payments || []) {
      if (pay[p.method]) pay[p.method].sales += p.amount;
    }
    for (const l of inv.lines) {
      const key = l.product_id;
      if (!items.has(key)) items.set(key, { product_id: key, name_ar: l.name_ar, name_en: l.name_en, qty: 0, amount: 0 });
      const it = items.get(key);
      it.qty += l.qty;
      it.amount += l.total;
    }
  }
  for (const rf of refunds) {
    if (rf.deleted || !inRange(rf.business_date)) continue;
    const d = day(rf.business_date);
    d.refunds += rf.amount;
    d.net -= rf.amount;
    totals.refunds += rf.amount;
    totals.net -= rf.amount;
    if (pay[rf.method]) pay[rf.method].refunds += rf.amount;
    for (const it of rf.items) {
      const key = it.product_id;
      if (!items.has(key)) items.set(key, { product_id: key, name_ar: it.name_ar, name_en: it.name_en, qty: 0, amount: 0 });
      const cur = items.get(key);
      cur.qty -= it.qty;
      cur.amount -= it.amount;
    }
  }
  totals.net += totals.gross;
  return {
    byDay: [...days.values()].sort((a, b) => (a.day < b.day ? -1 : 1)),
    byItem: [...items.values()].sort((a, b) => b.amount - a.amount),
    byPayment: Object.entries(pay).map(([method, v]) => ({
      method, sales: v.sales, refunds: v.refunds, net: v.sales - v.refunds,
    })),
    totals,
  };
}

export function csvEscape(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(headers, rows) {
  return [headers, ...rows].map((r) => r.map(csvEscape).join(',')).join('\r\n') + '\r\n';
}
