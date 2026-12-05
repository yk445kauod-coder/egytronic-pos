// Builds valid records the same way the till does, so the Worker sees real data.
import { priceLines, businessDate } from '../../public/js/core/invoice.js';
import { refundQuote } from '../../public/js/core/money.js';
import { formatNumber } from '../../public/js/core/ids.js';

export const SETTINGS = { tax_inclusive: true, invoice_discount: null };

// Cairo business day 2026-12-05 starts at 2026-12-04T22:00Z. Times below are inside that day.
export const DAY1 = Date.parse('2026-12-05T08:00:00Z');
export const DAY2 = Date.parse('2026-12-06T08:00:00Z');

export function makeInvoice({ deviceCode, seq, id, deviceId = 'dev-a', at = DAY1 + seq * 1000, staffId = 'staff-x', lines, cardShare = 0, status = 'paid', settings = SETTINGS }) {
  const inputLines = lines || [{ product_id: 'p-1', name_ar: 'قهوة', name_en: 'Coffee', unit_price: 3000, qty: 1, tax_rate: 1400 }];
  const priced = priceLines(inputLines, settings);
  const number = formatNumber(deviceCode, seq);
  let payments = [];
  if (status === 'paid') {
    const card = Math.min(cardShare, priced.total);
    payments = [{ method: 'cash', amount: priced.total - card }];
    if (card > 0) payments.push({ method: 'card', amount: card });
  }
  return {
    entity: 'invoices', id, number, device_code: deviceCode, device_id: deviceId, staff_id: staffId,
    created_at: at, business_date: businessDate(at), status, updated_at: at, deleted: 0,
    ...priced, payments,
  };
}

export function makeRefund({ invoice, id, items, prior = [], at = invoice.created_at + 60000, deviceId = 'dev-a' }) {
  const q = refundQuote(invoice.lines, prior, items.map((i) => ({ index: i.index, qty: i.qty })));
  return {
    entity: 'refunds', id, invoice_id: invoice.id, created_at: at, business_date: businessDate(at),
    method: invoice.payments[0]?.method === 'card' ? 'card' : 'cash', amount: q.amount,
    items: q.items.map((it) => {
      const line = invoice.lines[it.index];
      return { index: it.index, product_id: line.product_id, name_ar: line.name_ar, name_en: line.name_en, qty: it.qty, amount: it.amount };
    }),
    updated_at: at, device_id: deviceId, deleted: 0,
  };
}

export function tab(id, tableId, { updated_at = 1000, device_id = 'dev-a', status = 'open' } = {}) {
  return { entity: 'tabs', id, table_id: tableId, waiter_id: 'staff-x', status, updated_at, device_id, deleted: 0 };
}
