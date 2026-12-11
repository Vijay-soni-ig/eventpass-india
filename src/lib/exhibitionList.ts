import { formatShortDate } from "@/lib/dateFormat";

export type ExhibitionListView = "all" | "live" | "draft" | "paused" | "completed" | "cancelled" | "archived";
export type ExhibitionListSort = "createdAt_desc" | "startDate_asc" | "startDate_desc" | "name_asc";

export interface ExhibitionListParams {
  view: ExhibitionListView;
  search: string;
  sort: ExhibitionListSort;
  page: number;
  limit: number;
}

export interface ExhibitionListRow {
  id: string;
  name: string;
  status: "draft" | "live" | "paused" | "completed" | "cancelled";
  archived: boolean;
  category: string | null;
  venue: string | null;
  city: string | null;
  startDate: string | null;
  endDate: string | null;
  eventId: string | null;
  ticketsSold: number;
  /** Null for members who may not see payments. */
  revenue: number | null;
  stalls: { total: number; booked: number; reserved: number };
  exhibitors: { confirmed: number; toReview: number };
  /** What a draft still needs before it can go live. */
  missing: string[];
}

export interface ExhibitionListResponse {
  exhibitions: ExhibitionListRow[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<ExhibitionListView, number>;
  showRevenue: boolean;
}

export const EXHIBITION_LIST_PAGE_SIZE = 20;

export const EXHIBITION_VIEWS: { value: ExhibitionListView; label: string; tone?: string }[] = [
  { value: "all", label: "All exhibitions" },
  { value: "live", label: "Live", tone: "text-success-ink" },
  { value: "draft", label: "Drafts" },
  { value: "paused", label: "Paused", tone: "text-warning-ink" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled", tone: "text-destructive-ink" },
  { value: "archived", label: "Archived" },
];

export const EXHIBITION_SORTS: { value: ExhibitionListSort; label: string }[] = [
  { value: "createdAt_desc", label: "Newest" },
  { value: "startDate_asc", label: "Soonest" },
  { value: "startDate_desc", label: "Latest" },
  { value: "name_asc", label: "Name A–Z" },
];

/** Cancelled is rare: its tile shows only when there is one, or when it is the chosen view. */
export function visibleViews(counts: Record<ExhibitionListView, number>, current: ExhibitionListView) {
  return EXHIBITION_VIEWS.filter((view) => view.value !== "cancelled" || counts.cancelled > 0 || current === "cancelled");
}

export function isExhibitionListView(value: string | null): value is ExhibitionListView {
  return EXHIBITION_VIEWS.some((view) => view.value === value);
}

export function isExhibitionListSort(value: string | null): value is ExhibitionListSort {
  return EXHIBITION_SORTS.some((sort) => sort.value === value);
}

/** "12 Mar 2027 – 14 Mar 2027", one date when both are the same day, or nothing when the dates are not set. */
export function exhibitionDates(row: Pick<ExhibitionListRow, "startDate" | "endDate">): string | null {
  if (!row.startDate && !row.endDate) return null;
  if (!row.startDate || !row.endDate) return formatShortDate(row.startDate ?? row.endDate);
  const start = formatShortDate(row.startDate);
  const end = formatShortDate(row.endDate);
  return start === end ? start : `${start} – ${end}`;
}

/** "Venue, City", without the city twice when the venue already names it. */
export function exhibitionPlace(row: Pick<ExhibitionListRow, "venue" | "city">): string {
  const venue = row.venue?.trim() ?? "";
  const city = row.city?.trim() ?? "";
  if (!venue) return city;
  if (!city || venue.toLowerCase().includes(city.toLowerCase())) return venue;
  return `${venue}, ${city}`;
}

/** The empty state for a view, so a filtered-out list does not read as "create your first exhibition". */
export function emptyListMessage(view: ExhibitionListView, searching: boolean): { title: string; description: string } {
  if (searching) return { title: "No exhibitions match your search", description: "Try another name, city or venue." };
  if (view === "archived") return { title: "No archived exhibitions", description: "Exhibitions you archive appear here, and you can restore them." };
  if (view === "all") return { title: "No exhibitions yet", description: "Create your first exhibition to sell stalls and tickets." };
  return { title: `No ${view} exhibitions`, description: "Exhibitions appear here when they reach this status." };
}
