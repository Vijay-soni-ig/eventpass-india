import type { EventCancellationStatus } from "@/hooks/useEvents";
import { formatInr } from "@/lib/eventLifecycleConfirm";

export type CancellationTone = "progress" | "waiting" | "success" | "attention";

export interface CancellationView {
  tone: CancellationTone;
  headline: string;
  detail: string;
  /** 0-100: share of orders that no longer need anything from us (refunded or skipped). */
  percentDone: number;
  rows: Array<{ key: "refunded" | "pending" | "queued" | "failed" | "skipped"; label: string; count: number; amount: string | null }>;
}

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-IN")} ${count === 1 ? one : many}`;

/**
 * Turns the server's cancellation status into what the organizer reads. Kept pure so the
 * wording for each state is unit-tested (eventCancellationView.test.ts).
 */
export function describeCancellation(status: EventCancellationStatus): CancellationView {
  const { counts, amounts } = status;
  const money = (key: keyof NonNullable<EventCancellationStatus["amounts"]>) => (amounts ? formatInr(amounts[key]) : null);
  const settled = counts.refunded + counts.skipped;
  const percentDone = counts.total === 0 ? 100 : Math.round((settled / counts.total) * 100);

  const rows: CancellationView["rows"] = [
    { key: "refunded" as const, label: "Refunded", count: counts.refunded, amount: money("refunded") },
    { key: "pending" as const, label: "Waiting for the payment provider", count: counts.pending, amount: money("pending") },
    { key: "queued" as const, label: "Not started yet", count: counts.queued, amount: money("queued") },
    { key: "failed" as const, label: "Failed", count: counts.failed, amount: money("failed") },
    { key: "skipped" as const, label: "Not refunded (checked in or free)", count: counts.skipped, amount: null },
  ].filter((row) => row.count > 0);

  if (status.status !== "COMPLETED") {
    return {
      tone: "progress",
      headline: "Refunding orders",
      detail: counts.total === 0
        ? "Finding paid orders and messaging attendees. This page updates by itself."
        : `${plural(counts.total - counts.queued, "order")} of ${counts.total.toLocaleString("en-IN")} sent for refund so far. This page updates by itself.`,
      percentDone,
      rows,
    };
  }
  if (counts.failed > 0) {
    return {
      tone: "attention",
      headline: `${plural(counts.failed, "refund")} failed`,
      detail: "The other orders are unaffected. Check the reasons below, then retry the failed ones.",
      percentDone,
      rows,
    };
  }
  if (counts.pending > 0) {
    return {
      tone: "waiting",
      headline: "Refunds requested",
      detail: `${plural(counts.pending, "refund")} ${counts.pending === 1 ? "is" : "are"} waiting for the payment provider to confirm. That usually happens within a few minutes.`,
      percentDone,
      rows,
    };
  }
  return {
    tone: "success",
    headline: counts.total === 0 ? "No paid orders to refund" : "All refunds done",
    detail: counts.refunded > 0
      ? `${plural(counts.refunded, "order")} refunded in full${amounts ? `: ${formatInr(amounts.refunded)}` : ""}. Banks usually take 5 to 7 working days to show it.`
      : "Attendees and exhibitors have been messaged.",
    percentDone,
    rows,
  };
}

export const ISSUE_KIND_LABEL: Record<EventCancellationStatus["issues"][number]["kind"], string> = {
  EVENT_TICKET_ORDER: "Ticket order",
  EXHIBITION_TICKET: "Exhibition ticket",
  STALL_BOOKING: "Stall booking",
};
