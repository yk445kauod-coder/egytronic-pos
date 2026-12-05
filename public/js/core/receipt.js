// Receipt and invoice layouts built from one invoice record: the plain 80 mm slip and the branded
// A4 invoice (shop name, address, tax number, item table, totals, payment, invoice number, thank-you
// line). Pure functions that return HTML text; the till shows it and the browser print dialog prints it.
import { PosError } from './money.js';

export const RECEIPT_STYLES = ['plain', 'invoice'];

const LABELS = {
  en: {
    receipt: 'Receipt', invoice: 'Tax invoice', number: 'Invoice no.', date: 'Date', cashier: 'Cashier',
    item: 'Item', qty: 'Qty', price: 'Price', amount: 'Amount', subtotal: 'Subtotal', discounts: 'Discounts',
    tax: 'Tax', total: 'Total', paid: 'Paid', cash: 'Cash', card: 'Card', change: 'Change',
    address: 'Address', taxNo: 'Tax no.', voided: 'VOIDED', thanks: 'Thank you for your visit!', cur: 'EGP',
  },
  ar: {
    receipt: 'إيصال', invoice: 'فاتورة ضريبية', number: 'رقم الفاتورة', date: 'التاريخ', cashier: 'الكاشير',
    item: 'الصنف', qty: 'الكمية', price: 'السعر', amount: 'الإجمالي', subtotal: 'المجموع الفرعي', discounts: 'الخصومات',
    tax: 'الضريبة', total: 'الإجمالي المطلوب', paid: 'المدفوع', cash: 'كاش', card: 'فيزا', change: 'الباقي',
    address: 'العنوان', taxNo: 'الرقم الضريبي', voided: 'ملغاة', thanks: 'شكرًا لزيارتكم!', cur: 'ج.م',
  },
};

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

// Piasters to a text amount with two decimals, for example 1250 gives "12.50".
export function money(piasters) {
  return (Number(piasters || 0) / 100).toFixed(2);
}

function pick(ar, en, lang) {
  return lang === 'ar' ? (ar || en || '') : (en || ar || '');
}

function dateText(ts, lang) {
  if (!Number.isFinite(ts)) return '';
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG' : 'en-GB', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short' })
    .format(new Date(ts));
}

// Everything the two layouts show, already in text. Shop address and tax number are optional:
// blank values are left out of the layout. fallbackName is used when the shop has no name.
export function receiptModel(inv, shop = {}, lang = 'en', fallbackName = '') {
  if (!inv || !Array.isArray(inv.lines) || inv.lines.length === 0) throw new PosError('no_lines');
  const L = LABELS[lang === 'ar' ? 'ar' : 'en'];
  return {
    lang: lang === 'ar' ? 'ar' : 'en',
    labels: L,
    shopName: pick(shop.name_ar, shop.name_en, lang) || fallbackName,
    address: String(shop.address || '').trim(),
    taxNo: String(shop.tax_no || '').trim(),
    number: String(inv.number || ''),
    date: dateText(inv.created_at, lang),
    cashier: String(inv.staff_name || ''),
    rows: inv.lines.map((l) => ({
      qty: Number(l.qty),
      name: pick(l.name_ar, l.name_en, lang) || '-',
      unit: money(l.unit_price),
      total: money(l.total),
    })),
    subtotal: money(inv.subtotal),
    discount: inv.discount_total ? money(inv.discount_total) : '',
    tax: money(inv.tax),
    total: money(inv.total),
    payments: (inv.payments || []).map((p) => ({ label: L[p.method] || String(p.method || ''), amount: money(p.amount) })),
    change: inv.change ? money(inv.change) : '',
    voided: inv.status === 'voided',
  };
}

// The 80 mm slip: narrow, one column of items, totals and payment underneath.
export function plainReceiptHtml(m) {
  const L = m.labels;
  return `<article class="receipt" data-testid="receipt" data-style="plain">
    <h3>${esc(m.shopName)}</h3>
    ${m.address ? `<p>${esc(m.address)}</p>` : ''}
    ${m.taxNo ? `<p>${esc(L.taxNo)}: ${esc(m.taxNo)}</p>` : ''}
    <p>${esc(L.number)}: <b data-testid="invoice-number">${esc(m.number)}</b></p>
    <p>${esc(m.date)} ${esc(m.cashier)}</p>
    ${m.voided ? `<p class="big">${esc(L.voided)}</p>` : ''}
    <table class="rl">${m.rows.map((r) => `<tr><td>${r.qty} x ${esc(r.name)}</td><td>${r.total}</td></tr>`).join('')}</table>
    <p>${esc(L.subtotal)}: ${m.subtotal}</p>
    ${m.discount ? `<p>${esc(L.discounts)}: -${m.discount}</p>` : ''}
    <p>${esc(L.tax)}: ${m.tax}</p>
    <p class="big">${esc(L.total)}: ${m.total} ${esc(L.cur)}</p>
    ${m.payments.map((p) => `<p>${esc(p.label)}: ${p.amount}</p>`).join('')}
    ${m.change ? `<p>${esc(L.change)}: ${m.change}</p>` : ''}
    <p class="thanks">${esc(L.thanks)}</p>
  </article>`;
}

// The branded invoice: header with shop details and invoice number, item table, totals, payment, footer.
export function invoiceHtml(m) {
  const L = m.labels;
  return `<article class="invoice" data-testid="receipt" data-style="invoice">
    <header class="inv-head">
      <div class="inv-shop">
        <h2>${esc(m.shopName)}</h2>
        ${m.address ? `<p>${esc(L.address)}: ${esc(m.address)}</p>` : ''}
        ${m.taxNo ? `<p>${esc(L.taxNo)}: ${esc(m.taxNo)}</p>` : ''}
      </div>
      <div class="inv-meta">
        <p class="inv-title">${esc(L.invoice)}</p>
        <p>${esc(L.number)}: <b data-testid="invoice-number">${esc(m.number)}</b></p>
        <p>${esc(L.date)}: ${esc(m.date)}</p>
        ${m.cashier ? `<p>${esc(L.cashier)}: ${esc(m.cashier)}</p>` : ''}
      </div>
    </header>
    ${m.voided ? `<p class="inv-void">${esc(L.voided)}</p>` : ''}
    <table class="inv-items">
      <thead><tr><th>#</th><th>${esc(L.item)}</th><th>${esc(L.qty)}</th><th>${esc(L.price)}</th><th>${esc(L.amount)}</th></tr></thead>
      <tbody>${m.rows.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.name)}</td><td>${r.qty}</td><td>${r.unit}</td><td>${r.total}</td></tr>`).join('')}</tbody>
    </table>
    <div class="inv-totals">
      <p><span>${esc(L.subtotal)}</span><span>${m.subtotal}</span></p>
      ${m.discount ? `<p><span>${esc(L.discounts)}</span><span>-${m.discount}</span></p>` : ''}
      <p><span>${esc(L.tax)}</span><span>${m.tax}</span></p>
      <p class="inv-grand"><span>${esc(L.total)}</span><span>${m.total} ${esc(L.cur)}</span></p>
      ${m.payments.map((p) => `<p><span>${esc(L.paid)} (${esc(p.label)})</span><span>${p.amount}</span></p>`).join('')}
      ${m.change ? `<p><span>${esc(L.change)}</span><span>${m.change}</span></p>` : ''}
    </div>
    <footer class="inv-foot"><p>${esc(L.thanks)}</p></footer>
  </article>`;
}

// One of the two layouts. Unknown styles are refused rather than shown half-formatted.
export function receiptHtml(model, style = 'plain') {
  if (!RECEIPT_STYLES.includes(style)) throw new PosError('bad_style');
  return style === 'invoice' ? invoiceHtml(model) : plainReceiptHtml(model);
}
