import type { LimitQuestion, OrganizerSubscriptionEntry } from "@/hooks/organizer/useSubscription";

/** From here up a limit is shown as running out. The server's notifications use the same share. */
const NEARLY_FULL = 0.8;

export interface UsageRow {
  resource: LimitQuestion["resource"];
  label: string;
  used: number;
  limit: number | null;
  /** The event the numbers belong to. */
  event?: { id: string; title: string };
  runningOut: boolean;
}

/**
 * What an organizer has used, in the plan's own words. One event of one is how a per-event plan is meant to be used,
 * so it is never a warning. Limits that would repeat another one show only when they are the ones running out.
 */
export function usageRows(entry: OrganizerSubscriptionEntry): UsageRow[] {
  const of = (resource: UsageRow["resource"]) => entry.usage.find((u) => u.resource === resource) ?? { currentUsage: 0, limit: null };
  const nearly = (used: number, limit: number | null) => limit !== null && limit > 0 && used >= limit * NEARLY_FULL;
  const row = (resource: UsageRow["resource"], label: string): UsageRow => {
    const { currentUsage, limit } = of(resource);
    return { resource, label, used: currentUsage, limit, runningOut: nearly(currentUsage, limit) && !(resource === "exhibition" && limit === 1) };
  };
  const fullest = entry.fullestEvent;
  const attendees: UsageRow = {
    resource: "visitor", label: "Attendees", used: fullest?.attendees ?? 0, limit: fullest ? fullest.limit : entry.attendeePerEventLimit,
    ...(fullest ? { event: { id: fullest.id, title: fullest.title } } : {}),
    runningOut: fullest !== null && nearly(fullest.attendees, fullest.limit),
  };
  const everyEvent = row("visitor", "Attendees at all events");
  const exhibitors = row("exhibitor", "Exhibitors");
  const stalls = row("stall", "Stalls");
  return [
    row("exhibition", "Events"),
    attendees,
    ...(everyEvent.runningOut && !attendees.runningOut ? [everyEvent] : []),
    ...(stalls.limit === 0 ? [] : [stalls]),
    ...(exhibitors.runningOut && !stalls.runningOut ? [exhibitors] : []),
    row("team_member", "Team seats"),
  ];
}

/** The one limit to act on first: the fullest of those running out. */
export function mostUrgent(rows: UsageRow[]): UsageRow | null {
  return rows.filter((r) => r.runningOut).sort((a, b) => b.used / b.limit! - a.used / a.limit!)[0] ?? null;
}

export const usedText = (r: Pick<UsageRow, "used" | "limit">) => r.limit === null ? `${r.used.toLocaleString("en-IN")}, no limit` : `${r.used.toLocaleString("en-IN")} of ${r.limit.toLocaleString("en-IN")}`;
