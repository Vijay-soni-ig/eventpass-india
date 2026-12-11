export const VENUE_PAGE_SIZE = 25;

export interface VenueUsage {
  /** Events held at the venue, cancelled and archived ones left out. */
  events: number;
  /** Of those, the ones that have not ended yet. */
  upcoming: number;
  next: { id: string; title: string; startDate: string | null } | null;
}

/** The list request for a tab. Active leaves the status out, so inactive venues show beside active ones. */
export function venueListQuery({ tab, search, page }: { tab: "active" | "archived"; search: string; page: number }): string {
  const query = new URLSearchParams({ page: String(page), pageSize: String(VENUE_PAGE_SIZE) });
  if (tab === "archived") query.set("status", "archived");
  if (search.trim()) query.set("q", search.trim());
  return query.toString();
}

/** "Ahmedabad, Gujarat, India", leaving out what is not set. */
export function venuePlace(venue: { city: string | null; state: string | null; country: string | null }): string {
  return [venue.city, venue.state, venue.country].map((part) => part?.trim()).filter(Boolean).join(", ") || "Location not set";
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** "Used by 3 events, 1 upcoming" or "Not used by any event yet". */
export function venueUsageText(usage: VenueUsage): string {
  if (usage.events === 0) return "Not used by any event yet";
  return usage.upcoming > 0 ? `Used by ${plural(usage.events, "event")}, ${usage.upcoming} upcoming` : `Used by ${plural(usage.events, "past event")}`;
}

/** What archiving does, naming the upcoming events it touches. */
export function archiveVenueWarning(usage: VenueUsage | undefined): string {
  const base = "It disappears from the venue picker on your event forms. You can restore it from the Archived tab.";
  if (!usage || usage.upcoming === 0) return base;
  const they = usage.upcoming === 1 ? "its" : "their";
  return `${plural(usage.upcoming, "upcoming event")} ${usage.upcoming === 1 ? "is" : "are"} held here. While the venue is archived, ${they} public ${usage.upcoming === 1 ? "page stops" : "pages stop"} showing its address and map; the venue name and city typed on each event stay. ${base}`;
}
