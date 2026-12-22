/**
 * The one way to show an amount of money on organizer, exhibitor and admin screens.
 *
 * - Whole rupees show without decimals ("₹5,000"); amounts with paise show two decimals ("₹5,000.50").
 * - Receipts and invoices pass `fixed: true` so every line has two decimals ("₹5,000.00").
 * - INR uses the rupee sign; any other currency is shown as its code ("USD 12").
 */
export interface FormatMoneyOptions {
  currency?: string | null;
  /** Always show two decimals (receipts, invoices, payment history). */
  fixed?: boolean;
}

export function formatMoney(amount: number | string | null | undefined, options: FormatMoneyOptions = {}): string {
  const value = Number(amount ?? 0);
  const safe = Number.isFinite(value) ? value : 0;
  const hasPaise = Math.abs(safe * 100 - Math.round(safe * 100)) < 1e-6 && !Number.isInteger(safe);
  const digits = options.fixed || hasPaise ? 2 : 0;
  const text = safe.toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: 2 });
  const currency = (options.currency ?? "INR").toUpperCase();
  return currency === "INR" ? `₹${text}` : `${currency} ${text}`;
}
