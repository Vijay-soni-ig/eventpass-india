import type { EventSummary } from "@/hooks/useEvents";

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
 * actually does (routes/events.ts PATCH): cancelling closes sales and blocks re-publishing,
 * but it does NOT refund orders or message ticket holders automatically. Refunds are issued
 * from Payments. Don't promise automatic refunds here until the server does them.
 */
export function lifecycleConfirmCopy(target: LifecycleTarget, title: string, summary: EventSummary | null): LifecycleConfirmCopy {
  const holders = summary ? summary.tickets.active : null;
  const registrations = summary ? summary.registrations.confirmed + summary.registrations.pending : null;
  const stalls = summary?.exhibition?.confirmedStallBookings ?? 0;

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
  if (summary === null) {
    consequences.push("We couldn't load how many tickets and registrations this affects. Check Attendees and Payments before you continue.");
  } else {
    consequences.push(
      holders && holders > 0
        ? `${plural(holders, "ticket holder")} keep their tickets until you refund them. Refunds are not issued automatically: refund each order from Payments.`
        : "No active tickets are affected.",
    );
    if (summary.money && summary.money.net > 0) {
      consequences.push(`${formatInr(summary.money.net)} in ticket sales (after refunds so far) may need to be refunded.`);
    }
    if (registrations && registrations > 0) consequences.push(`${plural(registrations, "registration")} stay on record.`);
    if (stalls > 0) consequences.push(`${plural(stalls, "paid stall booking")} on the exhibition floor plan are not cancelled or refunded automatically.`);
  }
  consequences.push("Attendees and exhibitors are not messaged automatically. Tell them yourself, for example from Marketing.");
  consequences.push("A cancelled event can't be published again.");

  return {
    title: `Cancel “${title}”?`,
    description: "Ticket sales and registration close straight away, and the event and its public page are taken offline.",
    consequences,
    confirmLabel: "Cancel event",
    destructive: true,
    typeToConfirm: title,
  };
}
