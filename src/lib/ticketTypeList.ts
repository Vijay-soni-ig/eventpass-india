import type { VisitorEventOption } from "@/lib/visitorList";

export type TicketTypeSaleStatus = "on_sale" | "scheduled" | "ended" | "sold_out" | "off";
export type TicketTypeView = "all" | "on_sale" | "sold_out" | "not_on_sale";

export type OrganizerTicketTypeRow = {
  key: string;
  kind: "event" | "exhibition";
  name: string;
  eventName: string;
  eventId: string | null;
  exhibitionId: string | null;
  price: number;
  currency: string;
  taxPercent: number;
  capacity: number;
  sold: number;
  held: number;
  remaining: number;
  revenue: number | null;
  status: TicketTypeSaleStatus;
  saleStartsAt: string | null;
  saleEndsAt: string | null;
  managePath: string;
};

export type OrganizerTicketTypesResponse = {
  events: VisitorEventOption[];
  ticketTypes: OrganizerTicketTypeRow[];
  showRevenue: boolean;
};

export const TICKET_TYPE_VIEWS: { value: TicketTypeView; label: string; tone: string }[] = [
  { value: "all", label: "All ticket types", tone: "text-foreground" },
  { value: "on_sale", label: "On sale", tone: "text-success-ink" },
  { value: "sold_out", label: "Sold out", tone: "text-warning-ink" },
  { value: "not_on_sale", label: "Not on sale", tone: "text-muted-foreground" },
];

/** The badge colour key and the words shown for each sale status. */
export const SALE_STATUS: Record<TicketTypeSaleStatus, { badge: string; label: string }> = {
  on_sale: { badge: "active", label: "On sale" },
  scheduled: { badge: "pending", label: "Not on sale yet" },
  ended: { badge: "completed", label: "Sale ended" },
  sold_out: { badge: "sold", label: "Sold out" },
  off: { badge: "inactive", label: "Turned off" },
};

const VIEW_OF_STATUS: Record<TicketTypeSaleStatus, Exclude<TicketTypeView, "all">> = {
  on_sale: "on_sale",
  sold_out: "sold_out",
  scheduled: "not_on_sale",
  ended: "not_on_sale",
  off: "not_on_sale",
};

/** The picker value ("event:<id>" / "exhibition:<id>") a ticket type belongs to. */
export const ticketTypeEventValue = (row: Pick<OrganizerTicketTypeRow, "kind" | "eventId" | "exhibitionId">) =>
  row.kind === "exhibition" ? `exhibition:${row.exhibitionId}` : `event:${row.eventId}`;

/** Where to add ticket types for the picked event filter value (`event:<id>` / `exhibition:<id>`); null for "all". */
export function addTicketsPath(event: string): string | null {
  const [kind, id] = event.split(":");
  if (!id) return null;
  if (kind === "event") return `/organizer/events/${id}/tickets`;
  if (kind === "exhibition") return `/organizer/exhibitions/${id}/tickets`;
  return null;
}

export function matchesTicketTypeFilters(row: OrganizerTicketTypeRow, filters: { event: string; search: string; view: TicketTypeView }) {
  if (filters.event !== "all" && ticketTypeEventValue(row) !== filters.event) return false;
  if (filters.view !== "all" && VIEW_OF_STATUS[row.status] !== filters.view) return false;
  const term = filters.search.trim().toLowerCase();
  if (term && !row.name.toLowerCase().includes(term) && !row.eventName.toLowerCase().includes(term)) return false;
  return true;
}

export function countTicketTypeViews(rows: OrganizerTicketTypeRow[]): Record<TicketTypeView, number> {
  const counts: Record<TicketTypeView, number> = { all: rows.length, on_sale: 0, sold_out: 0, not_on_sale: 0 };
  for (const row of rows) counts[VIEW_OF_STATUS[row.status]] += 1;
  return counts;
}

/** Tickets sold and money taken across rows; revenue is null when none of it may be shown. */
export function ticketTypeTotals(rows: OrganizerTicketTypeRow[]) {
  const sold = rows.reduce((sum, row) => sum + row.sold, 0);
  const withRevenue = rows.filter((row) => row.revenue !== null);
  const revenue = withRevenue.length ? Math.round(withRevenue.reduce((sum, row) => sum + (row.revenue ?? 0), 0) * 100) / 100 : null;
  return { sold, revenue };
}

export const formatMoney = (amount: number, currency = "INR") =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 2 }).format(amount);
