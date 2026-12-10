import type { PaymentStatus } from "@/hooks/organizer/useOrganizerPayments";

export type PaymentView = "all" | "paid" | "refunded" | "not_completed";

export type PaymentRowLike = {
  status: string;
  amount: string | number;
  refundedAmount: string | number;
};

export const PAYMENT_VIEWS: { value: PaymentView; label: string; tone: string }[] = [
  { value: "all", label: "All payments", tone: "text-foreground" },
  { value: "paid", label: "Paid", tone: "text-success-ink" },
  { value: "refunded", label: "Refunded", tone: "text-warning-ink" },
  { value: "not_completed", label: "Not completed", tone: "text-muted-foreground" },
];

/** Badge colour and words for a payment status, from the payer's side. */
export const PAYMENT_STATUS: Record<PaymentStatus, { badge: string; label: string }> = {
  paid: { badge: "paid", label: "Paid" },
  partially_refunded: { badge: "partially_refunded", label: "Part refunded" },
  refunded: { badge: "refunded", label: "Refunded" },
  created: { badge: "created", label: "Not paid" },
  pending: { badge: "pending", label: "Waiting for payment" },
  failed: { badge: "failed", label: "Failed" },
  cancelled: { badge: "cancelled", label: "Cancelled" },
};

export function paymentStatusMeta(status: string) {
  return PAYMENT_STATUS[status as PaymentStatus] ?? { badge: status, label: status.replace(/_/g, " ") };
}

export function paymentView(status: string): Exclude<PaymentView, "all"> {
  if (status === "paid") return "paid";
  if (status === "refunded" || status === "partially_refunded") return "refunded";
  return "not_completed";
}

export function countPaymentViews(rows: PaymentRowLike[]): Record<PaymentView, number> {
  const counts: Record<PaymentView, number> = { all: rows.length, paid: 0, refunded: 0, not_completed: 0 };
  for (const row of rows) counts[paymentView(row.status)] += 1;
  return counts;
}

const TAKEN = new Set(["paid", "partially_refunded", "refunded"]);

/** Money taken, money given back, and what is left, over payments that went through. */
export function paymentTotals(rows: PaymentRowLike[]) {
  let received = 0;
  let refunded = 0;
  for (const row of rows) {
    if (!TAKEN.has(row.status)) continue;
    received += Number(row.amount) || 0;
    refunded += Number(row.refundedAmount) || 0;
  }
  const round = (value: number) => Math.round(value * 100) / 100;
  return { received: round(received), refunded: round(refunded), net: round(received - refunded) };
}

/** A CSV cell that a spreadsheet will not run as a formula. */
export function csvCell(value: unknown): string {
  const text = String(value ?? "");
  return `"${(/^[=+\-@]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
}
