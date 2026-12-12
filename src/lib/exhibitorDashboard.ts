import type { Participation } from "@/hooks/exhibitor/useParticipations";

const DASHBOARD_CONFIRMED_LIMIT = 5;

/**
 * Confirmed exhibitions for the dashboard: upcoming and running ones first (soonest start at the top), then ones
 * that have ended (most recent first), at most five.
 */
export function dashboardConfirmed(participations: Participation[], now = Date.now()) {
  const endOf = (p: Participation) => {
    const value = p.exhibition?.endDate ?? p.exhibition?.startDate;
    return value ? new Date(value).getTime() : Number.POSITIVE_INFINITY;
  };
  const startOf = (p: Participation) => (p.exhibition?.startDate ? new Date(p.exhibition.startDate).getTime() : Number.POSITIVE_INFINITY);
  const confirmed = participations.filter((p) => p.status === "confirmed");
  const upcoming = confirmed.filter((p) => endOf(p) >= now).sort((a, b) => startOf(a) - startOf(b));
  const ended = confirmed.filter((p) => endOf(p) < now).sort((a, b) => endOf(b) - endOf(a));
  return [
    ...upcoming.map((participation) => ({ participation, ended: false })),
    ...ended.map((participation) => ({ participation, ended: true })),
  ].slice(0, DASHBOARD_CONFIRMED_LIMIT);
}
