/** One ticket row on My tickets. */
export type MyTicketStatus = "active" | "refunding" | "used" | "pending" | "failed" | "cancelled" | "refunded";
export type MyTicketBucket = "upcoming" | "past" | "cancelled";

export interface EventTicketRow {
  id: string;
  eventId: string;
  orderId: string;
  eventTitle: string;
  eventStartDate: string | null;
  eventEndDate: string | null;
  visitDate: string | null;
  /** Set while the organizer keeps the QR code back until closer to the event. */
  entryCodeOpensAt?: string | null;
  venue: string | null;
  city: string | null;
  coverImageUrl: string | null;
  ticketTypeName: string;
  /** The seat, for a ticket sold by seat. */
  seatLabel?: string | null;
  ticketCode: string;
  status: "ACTIVE" | "CANCELLED" | "REFUNDED" | "USED";
  /** The refund was approved and the money is on its way; the gate no longer accepts the ticket. */
  refundInProgress?: boolean;
  attendeeName: string;
  orderQuantity?: number;
  timezone?: string;
}

export interface MyTicket {
  key: string;
  id: string;
  /** The event the ticket is for. */
  eventId: string;
  title: string;
  /** The day to show: the chosen visit date, else the event's first day. */
  date: string | null;
  lastDay: string | null;
  venue: string | null;
  city: string | null;
  coverImageUrl: string | null;
  ticketName: string;
  quantity: number;
  status: MyTicketStatus;
  reference: string;
  href: string;
  bucket: MyTicketBucket;
  /** The QR code appears at this moment; null = it is there. */
  codeOpensAt: string | null;
}

/** Badge colour and words for each status (StatusBadge keys). */
export const MY_TICKET_BADGE: Record<MyTicketStatus, { status: string; label: string }> = {
  active: { status: "active", label: "Valid" },
  refunding: { status: "pending", label: "Refund on its way" },
  used: { status: "completed", label: "Checked in" },
  pending: { status: "pending", label: "Payment pending" },
  failed: { status: "failed", label: "Payment failed" },
  cancelled: { status: "cancelled", label: "Cancelled" },
  refunded: { status: "refunded", label: "Refunded" },
};

const day = (value: string | null) => (value ? value.slice(0, 10) : null);

function bucketFor(status: MyTicketStatus, lastDay: string | null, today: string): MyTicketBucket {
  if (status === "cancelled" || status === "refunding" || status === "refunded" || status === "failed") return "cancelled";
  // Dates are date-only; the event is past once its last day is before today. A checked-in ticket stays upcoming until
  // then: it gets back in on later days of the event, and exhibitors scan it to capture leads.
  if (lastDay && lastDay < today) return "past";
  return "upcoming";
}

export function fromEventTicket(ticket: EventTicketRow, today: string): MyTicket {
  const status: MyTicketStatus = ticket.status === "ACTIVE" ? (ticket.refundInProgress ? "refunding" : "active") : ticket.status === "USED" ? "used" : ticket.status === "REFUNDED" ? "refunded" : "cancelled";
  const date = day(ticket.visitDate ?? ticket.eventStartDate);
  const lastDay = day(ticket.visitDate ?? ticket.eventEndDate ?? ticket.eventStartDate);
  return {
    key: `event:${ticket.id}`,
    id: ticket.id,
    eventId: ticket.eventId,
    title: ticket.eventTitle,
    codeOpensAt: ticket.entryCodeOpensAt ?? null,
    date,
    lastDay,
    venue: ticket.venue,
    city: ticket.city,
    coverImageUrl: ticket.coverImageUrl,
    ticketName: ticket.seatLabel ? `${ticket.ticketTypeName} · ${ticket.seatLabel}` : ticket.ticketTypeName,
    quantity: 1,
    status,
    reference: ticket.ticketCode,
    href: `/my-tickets/event/${ticket.id}`,
    bucket: bucketFor(status, lastDay, today),
  };
}

/**
 * The list order. Upcoming: soonest first (undated last). Past and cancelled: most recent first.
 */
export function sortMyTickets(eventTickets: EventTicketRow[], today: string): MyTicket[] {
  const all = eventTickets.map((t) => fromEventTicket(t, today));
  return all.sort((a, b) => {
    const order: Record<MyTicketBucket, number> = { upcoming: 0, past: 1, cancelled: 2 };
    if (a.bucket !== b.bucket) return order[a.bucket] - order[b.bucket];
    const ad = a.date ?? "9999-12-31";
    const bd = b.date ?? "9999-12-31";
    return a.bucket === "upcoming" ? ad.localeCompare(bd) : bd.localeCompare(ad);
  });
}

/** Whether the ticket's QR code is shown: a valid ticket, or a checked-in one while its event is still on. */
export function ticketShowsQr(ticket: Pick<MyTicket, "status" | "bucket">): boolean {
  return ticket.status === "active" || (ticket.status === "used" && ticket.bucket === "upcoming");
}

/** A ticket for an event running today, still showing its code: the day its QR code is needed at the gate and stalls. */
export function isForToday(ticket: Pick<MyTicket, "status" | "date" | "lastDay">, today: string): boolean {
  if ((ticket.status !== "active" && ticket.status !== "used") || !ticket.date) return false;
  return ticket.date <= today && (ticket.lastDay ?? ticket.date) >= today;
}

export const todayInIndia = (now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
