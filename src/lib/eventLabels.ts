import type { TicketSummary } from "@/types/event";

/** Visitor-facing names for EventType. Order is the filter order on discovery. */
export const EVENT_TYPE_LABELS: Record<string, string> = {
  EXHIBITION: "Exhibition",
  CONFERENCE: "Conference",
  WORKSHOP: "Workshop",
  SEMINAR: "Seminar",
  CONCERT: "Concert",
  FESTIVAL: "Festival",
  SPORTS: "Sports",
  COMMUNITY: "Community",
  OTHER: "Other",
};

export function eventTypeLabel(type: string | null | undefined): string {
  if (!type) return "Event";
  return EVENT_TYPE_LABELS[type] ?? type.charAt(0) + type.slice(1).toLowerCase().replace(/_/g, " ");
}

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
export const formatRupees = (amount: number) => inr.format(amount);

/** "Free", "From ₹1,500", "Free and paid tickets" or "Sold out". Null when the event sells no tickets. */
export function ticketPriceLabel(summary: TicketSummary | null | undefined): { text: string; soldOut: boolean; amount?: number } | null {
  if (!summary) return null;
  if (summary.soldOut) return { text: "Sold out", soldOut: true };
  if (summary.maxPrice <= 0) return { text: "Free", soldOut: false };
  if (summary.minPrice <= 0) return { text: "Free and paid tickets", soldOut: false };
  return { text: `From ${formatRupees(summary.minPrice)}`, soldOut: false, amount: summary.minPrice };
}

/** "1 event", "6 exhibitions". */
export function eventCountLabel(total: number, type: string | null | undefined): string {
  const noun = type ? eventTypeLabel(type).toLowerCase() : "event";
  const plural = noun.endsWith("s") ? `${noun} events` : `${noun}s`;
  if (noun === "other") return `${total.toLocaleString("en-IN")} ${total === 1 ? "other event" : "other events"}`;
  return `${total.toLocaleString("en-IN")} ${total === 1 ? noun : plural}`;
}

/**
 * A status or other stored code in plain words: "PAYMENT_PENDING" -> "Payment pending",
 * "applied" -> "Applied". For codes with no dedicated label of their own.
 */
export function readableCode(code: string | null | undefined): string {
  if (!code) return "";
  const words = code.replace(/_/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
