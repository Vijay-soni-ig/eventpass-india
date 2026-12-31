import type { PaymentStatus } from "@/hooks/organizer/useOrganizerPayments";
import type { VisitorEventOption } from "@/lib/visitorList";

export type PaymentView = "all" | "paid" | "refunded" | "not_completed";

export const PAYMENT_VIEWS: { value: PaymentView; label: string; tone: string }[] = [
  { value: "all", label: "All payments", tone: "text-foreground" },
  { value: "paid", label: "Paid", tone: "text-success-ink" },
  { value: "refunded", label: "Refunded", tone: "text-warning-ink" },
  { value: "not_completed", label: "Not completed", tone: "text-muted-foreground" },
];

/** Badge colour and words for a payment status, from the payer's side. */
export const PAYMENT_STATUS: Record<PaymentStatus | "refund_due", { badge: string; label: string }> = {
  paid: { badge: "paid", label: "Paid" },
  partially_refunded: { badge: "partially_refunded", label: "Part refunded" },
  refunded: { badge: "refunded", label: "Refunded" },
  created: { badge: "created", label: "Not paid" },
  pending: { badge: "pending", label: "Waiting for payment" },
  failed: { badge: "failed", label: "Failed" },
  cancelled: { badge: "cancelled", label: "Cancelled" },
  // Money taken but no ticket could be issued: the buyer is owed a refund.
  refund_due: { badge: "overdue", label: "Refund due" },
};

export function paymentStatusMeta(status: string) {
  return PAYMENT_STATUS[status as PaymentStatus] ?? { badge: status, label: status.replace(/_/g, " ") };
}

export type PaymentType = "order" | "stall";

export const PAYMENT_TYPE_LABEL: Record<PaymentType, string> = { order: "Ticket order", stall: "Stall" };

/** One payment row as GET /api/organizer/payments/overview returns it. */
export type PaymentRow = {
  key: string;
  type: PaymentType;
  paymentId: string | null;
  who: string;
  eventKey: string;
  eventName: string;
  what: string;
  amount: string | number;
  refundedAmount: string | number;
  status: string;
  createdAt: string;
  reference: string;
  /** Orders are refunded whole here; one ticket of an order is refunded from Visitors. */
  allowPartialRefund: boolean;
  /** False once a ticket in it was used at the gate. */
  canRefund: boolean;
};

export type PaymentsPage = {
  events: VisitorEventOption[];
  counts: Record<PaymentView, number>;
  totals: { received: number; refunded: number; net: number };
  total: number;
  page: number;
  pageSize: number;
  payments: PaymentRow[];
};

/** Query string for the list and export endpoints. */
export function paymentQuery(filters: { event: string; view: PaymentView; search: string; page?: number }): string {
  const query = new URLSearchParams();
  if (filters.event !== "all") query.set("event", filters.event);
  if (filters.view !== "all") query.set("view", filters.view);
  const search = filters.search.trim();
  if (search) query.set("search", search);
  if (filters.page && filters.page > 1) query.set("page", String(filters.page));
  const text = query.toString();
  return text ? `?${text}` : "";
}

/** A refund can be asked for here: it went through, has money left on it, and no ticket in it was used. */
export function canOfferRefund(row: PaymentRow): boolean {
  return row.canRefund && !!row.paymentId && Number(row.amount) > Number(row.refundedAmount) && (row.status === "paid" || row.status === "partially_refunded" || row.status === "refund_due");
}
