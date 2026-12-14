import { formatInr } from "@/lib/livePlans";

/**
 * What ExhibitTix takes on paid ticket and stall orders, as the server reports it
 * (GET /api/pricing/plans). Null: nothing, which is the "0% commission" promise the
 * site makes today. Every public claim about commission reads it, so the day a fee
 * is published the claims change with it instead of going stale.
 */
export interface LiveCommission {
  feeType: "fixed" | "percentage" | "percentage_plus_fixed";
  feePercent: number | null;
  feeFixedAmount: number | null;
  paidBy: "organizer" | "attendee";
}

export type CommissionInput = LiveCommission | null | undefined;

export function hasCommission(commission: CommissionInput): commission is LiveCommission {
  return Boolean(commission);
}

const pct = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2).replace(/0+$/, "").replace(/\.$/, "")}%`;

/** "0%" when nothing is taken, else "3.5%", "₹5 per order" or "3.5% + ₹5". */
export function commissionShort(commission: CommissionInput): string {
  if (!commission) return "0%";
  const percent = commission.feePercent !== null && commission.feeType !== "fixed" ? pct(commission.feePercent) : null;
  const fixed = commission.feeFixedAmount !== null && commission.feeType !== "percentage" ? `${formatInr(commission.feeFixedAmount)}${percent ? "" : " per order"}` : null;
  return [percent, fixed].filter(Boolean).join(" + ") || "0%";
}

/** "0% commission", or "3.5% platform fee". */
export function commissionLabel(commission: CommissionInput): string {
  return commission ? `${commissionShort(commission)} platform fee` : "0% commission";
}

/** Who pays it, in plain words. */
export function feePayerText(commission: LiveCommission): string {
  return commission.paidBy === "attendee" ? "added at checkout and paid by the buyer" : "taken from your payout";
}

/** A rough fee in rupees on a sales total, for the worked examples: the percentage part plus the fixed part for each order. */
export function estimatedFee(commission: LiveCommission, sales: number, orders: number): number {
  const percent = commission.feeType !== "fixed" && commission.feePercent !== null ? (sales * commission.feePercent) / 100 : 0;
  const fixed = commission.feeType !== "percentage" && commission.feeFixedAmount !== null ? commission.feeFixedAmount * orders : 0;
  return Math.round(percent + fixed);
}
