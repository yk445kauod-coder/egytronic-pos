// One place for money display. The currency is Egyptian pounds (EGP).
// Amounts are plain numbers in pounds; rounding happens in orders.ts.
export const CURRENCY_CODE = 'EGP';

export function money(value: unknown): string {
  const n = Number(value);
  const safe = Number.isFinite(n) ? n : 0;
  const sign = safe < 0 ? '-' : '';
  return `${sign}${CURRENCY_CODE} ${Math.abs(safe).toFixed(2)}`;
}
