export type VisitorView = "all" | "checked_in" | "not_checked_in" | "cancelled";
export type VisitorStatus = "active" | "checked_in" | "cancelled" | "refunded";

export type VisitorRow = {
  id: string;
  source: "ticket" | "booking";
  eventId: string | null;
  exhibitionId: string | null;
  eventName: string;
  ticketTypeName: string | null;
  /** The seat, for a ticket sold by seat. */
  seatLabel?: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  reference: string;
  quantity: number;
  status: VisitorStatus;
  checkedInAt: string | null;
  issuedAt: string;
  /** The payment that bought it; a single ticket is refunded through it. */
  paymentId: string | null;
};

export type VisitorEventOption = { value: string; kind: "event" | "exhibition"; name: string; startDate: string | null };
export type VisitorCounts = Record<VisitorView, number>;

export type VisitorsPage = {
  events: VisitorEventOption[];
  counts: VisitorCounts;
  total: number;
  page: number;
  pageSize: number;
  visitors: VisitorRow[];
};

export const VISITOR_VIEWS: { value: VisitorView; label: string; tone: string }[] = [
  { value: "all", label: "All tickets", tone: "text-foreground" },
  { value: "checked_in", label: "Checked in", tone: "text-success-ink" },
  { value: "not_checked_in", label: "Not checked in", tone: "text-warning-ink" },
  { value: "cancelled", label: "Cancelled or refunded", tone: "text-muted-foreground" },
];

/** The badge colour key and the words shown for each ticket status. */
export const VISITOR_STATUS: Record<VisitorStatus, { badge: string; label: string }> = {
  active: { badge: "pending", label: "Not checked in" },
  checked_in: { badge: "checked_in", label: "Checked in" },
  cancelled: { badge: "cancelled", label: "Cancelled" },
  refunded: { badge: "refunded", label: "Refunded" },
};

/**
 * The event picked in the page URL. `?event=event:<id>` or `?event=exhibition:<id>`;
 * the older `?exhibitionId=<id>` links from an exhibition's workspace still work.
 */
export function visitorEventFromParams(params: URLSearchParams): string {
  const event = params.get("event");
  if (event && /^(event|exhibition):[A-Za-z0-9_-]{1,64}$/.test(event)) return event;
  const exhibitionId = params.get("exhibitionId");
  if (exhibitionId && /^[A-Za-z0-9_-]{1,64}$/.test(exhibitionId)) return `exhibition:${exhibitionId}`;
  return "all";
}

/** Query string for the list and export endpoints. */
export function visitorQuery(filters: { event: string; view: VisitorView; search: string; page?: number }): string {
  const query = new URLSearchParams();
  if (filters.event !== "all") query.set("event", filters.event);
  if (filters.view !== "all") query.set("view", filters.view);
  const search = filters.search.trim();
  if (search) query.set("search", search);
  if (filters.page && filters.page > 1) query.set("page", String(filters.page));
  const text = query.toString();
  return text ? `?${text}` : "";
}

/** Checked in, as a share of tickets that are still valid. Null when there are none. */
export function attendanceRate(counts: VisitorCounts): number | null {
  const valid = counts.checked_in + counts.not_checked_in;
  return valid === 0 ? null : Math.round((counts.checked_in / valid) * 100);
}

/** Where the event's own page is: the event overview, or the exhibition workspace. */
export function visitorEventPath(row: Pick<VisitorRow, "source" | "eventId" | "exhibitionId">): string | null {
  if (row.exhibitionId) return `/organizer/exhibitions/${row.exhibitionId}`;
  if (row.eventId) return `/organizer/events/${row.eventId}`;
  return null;
}

/** "Showing x–y of z" bounds for a server page. */
export function pageBounds(page: number, pageSize: number, total: number) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  return { totalPages, from, to: Math.min(page * pageSize, total) };
}
