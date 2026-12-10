import type { VisitorEventOption } from "@/lib/visitorList";

export type LeadView = "all" | "new" | "in_progress" | "converted" | "lost";

export type OrganizerLeadRow = {
  id: string;
  source: "exhibition_lead" | "event_lead";
  eventId: string | null;
  exhibitionId: string | null;
  eventName: string;
  exhibitorName: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  company: string | null;
  status: string;
  priority: string;
  capturedAt: string;
};

export type OrganizerLeadsPage = {
  events: VisitorEventOption[];
  counts: Record<LeadView, number>;
  total: number;
  page: number;
  pageSize: number;
  leads: OrganizerLeadRow[];
};

export const LEAD_VIEWS: { value: LeadView; label: string; tone: string }[] = [
  { value: "all", label: "All leads", tone: "text-foreground" },
  { value: "new", label: "New", tone: "text-primary" },
  { value: "in_progress", label: "In progress", tone: "text-warning-ink" },
  { value: "converted", label: "Converted", tone: "text-success-ink" },
  { value: "lost", label: "Lost", tone: "text-muted-foreground" },
];

/** Badge colour key for a lead status (both lead systems, lower-cased). */
export function leadStatusBadge(status: string): string {
  if (status === "converted") return "approved";
  if (status === "lost") return "closed";
  if (status === "new") return "open";
  return "in_progress";
}

export const leadStatusLabel = (status: string) => status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, " ");

/** Where a lead's detail page is: exhibition leads and event leads come from different tables. */
export const leadDetailPath = (row: Pick<OrganizerLeadRow, "source" | "id">) =>
  row.source === "event_lead" ? `/organizer/leads/event/${row.id}` : `/organizer/leads/${row.id}`;

export function leadQuery(filters: { event: string; view: LeadView; search: string; page?: number }): string {
  const query = new URLSearchParams();
  if (filters.event !== "all") query.set("event", filters.event);
  if (filters.view !== "all") query.set("view", filters.view);
  const search = filters.search.trim();
  if (search) query.set("search", search);
  if (filters.page && filters.page > 1) query.set("page", String(filters.page));
  const text = query.toString();
  return text ? `?${text}` : "";
}
