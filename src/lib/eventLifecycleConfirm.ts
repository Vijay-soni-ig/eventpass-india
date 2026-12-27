import type { EventCancellationPreview, EventSummary } from "@/hooks/useEvents";

export type LifecycleTarget = "PAUSED" | "COMPLETED" | "CANCELLED";

export interface LifecycleConfirmCopy {
  title: string;
  description: string;
  consequences: string[];
  confirmLabel: string;
  destructive: boolean;
  /** Cancelling can't be undone, so the organizer types the event name. */
  typeToConfirm?: string;
}

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-IN")} ${count === 1 ? one : many}`;

export const formatInr = (amount: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(amount);

/**
 * What the organizer is told before a lifecycle change. Copy must match what the server
 * actually does. Cancelling (server/src/lib/eventCancellation.ts) closes sales and check-in,
 * refunds every paid order in full in the background, and messages ticket holders,
 * registrants and exhibitors. Checked-in tickets and free orders are not refunded.
 */
export function lifecycleConfirmCopy(
  target: LifecycleTarget,
  title: string,
  summary: EventSummary | null,
  preview: EventCancellationPreview | null = null,
): LifecycleConfirmCopy {
  const holders = summary ? summary.tickets.active : null;

  if (target === "PAUSED") {
    return {
      title: "Pause this event?",
      description: "The event and its public page are taken offline, and new ticket sales and registrations stop until you resume it.",
      consequences: [
        holders !== null && holders > 0
          ? `${plural(holders, "existing ticket")} stay valid and can still be checked in.`
          : "Existing tickets stay valid.",
        "You can resume and publish again at any time.",
      ],
      confirmLabel: "Pause event",
      destructive: false,
    };
  }

  if (target === "COMPLETED") {
    return {
      title: "Mark this event as completed?",
      description: "Use this once the event has taken place. Ticket sales and registration close, the event leaves discovery, and this can't be undone.",
      consequences: [
        summary ? `${plural(summary.checkIns, "check-in")} recorded so far.` : "Check-in records are kept.",
        "Orders, payments, leads and analytics are kept.",
      ],
      confirmLabel: "Mark as completed",
      destructive: false,
    };
  }

  const consequences: string[] = [];
  if (preview === null) {
    consequences.push("We couldn't load how many orders this affects. Every paid order is still refunded in full, and you can follow progress on this page.");
  } else {
    const { orders, totalAmount, stallBookings, feeAmount } = preview.refunds;
    if (orders === 0) {
      consequences.push("No paid orders to refund.");
    } else {
      const what = stallBookings > 0 && stallBookings === orders
        ? plural(orders, "stall booking")
        : stallBookings > 0
          ? `${plural(orders, "paid order")} (including ${plural(stallBookings, "stall booking")})`
          : plural(orders, "paid order");
      consequences.push(
        totalAmount !== null
          ? `${what} will be refunded in full: ${formatInr(totalAmount)} in total, back to the original payment method.`
          : `${what} will be refunded in full to the original payment method.`,
      );
      if (feeAmount) consequences.push(`Razorpay does not return its payment fee on refunds, so about ${formatInr(feeAmount)} comes off your ExhibitTix balance.`);
    }
    const skipped = preview.notRefunded.checkedIn;
    if (skipped > 0) consequences.push(`${plural(skipped, "order")} with a ticket already checked in ${skipped === 1 ? "is" : "are"} not refunded automatically.`);
    const direct = preview.notRefunded.directToOrganizer ?? 0;
    if (direct > 0) consequences.push(`${plural(direct, "order")} paid at your counter or straight to your UPI or bank ${direct === 1 ? "is" : "are"} not refunded automatically: return that money yourself.`);
    const people = preview.notices.attendees;
    const exhibitors = preview.notices.exhibitors;
    const notified = [people > 0 ? plural(people, "ticket holder or registrant", "ticket holders and registrants") : null, exhibitors > 0 ? plural(exhibitors, "exhibitor") : null].filter(Boolean);
    consequences.push(notified.length > 0 ? `${notified.join(" and ")} ${people + exhibitors === 1 ? "gets" : "get"} an in-app message and an email.` : "Nobody has booked yet, so nobody is messaged.");
    const unreachable = preview.notices.withoutEmail ?? 0;
    if (unreachable > 0) consequences.push(`${plural(unreachable, "ticket")} sold or given at your counter without an email address: tell ${unreachable === 1 ? "that person" : "those people"} yourself.`);
  }
  consequences.push("Tickets stop working at check-in straight away.");
  consequences.push("A cancelled event can't be published again.");

  return {
    title: `Cancel “${title}”?`,
    description: "Ticket sales and registration close straight away, and the event and its public page are taken offline.",
    consequences,
    confirmLabel: "Cancel event and refund",
    destructive: true,
    typeToConfirm: title,
  };
}
