export const CHECK_IN_EVENT_KEY = "eventpass_checkin_event";

type EventLike = { id: string; startDate?: string | null; endDate?: string | null };

const day = (value: string) => value.slice(0, 10);

/**
 * Which event the gate scanner opens on: the one in the link, else the one
 * this device used last, else one running today, else the next one to start,
 * else the most recent. Staff should not have to pick it on every visit.
 */
export function defaultCheckInEventId(
  events: EventLike[],
  options: { requested?: string | null; remembered?: string | null; today: string },
): string {
  const known = (id?: string | null) => (id && events.some((event) => event.id === id) ? id : null);
  const fromLink = known(options.requested);
  if (fromLink) return fromLink;
  const fromDevice = known(options.remembered);
  if (fromDevice) return fromDevice;

  const today = day(options.today);
  const dated = events.filter((event): event is EventLike & { startDate: string } => Boolean(event.startDate));
  const running = dated.find((event) => day(event.startDate) <= today && day(event.endDate ?? event.startDate) >= today);
  if (running) return running.id;
  const upcoming = dated
    .filter((event) => day(event.startDate) > today)
    .sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
  if (upcoming) return upcoming.id;
  const latest = [...dated].sort((a, b) => b.startDate.localeCompare(a.startDate))[0];
  return latest?.id ?? events[0]?.id ?? "";
}

export type CheckInScanState = "success" | "duplicate" | "rejected" | "error" | "queued";

/** The colour of the result card, so staff can read it at a glance. */
export function scanResultTone(state: CheckInScanState): string {
  if (state === "success") return "border-success/50 bg-success/10";
  if (state === "duplicate" || state === "queued") return "border-warning/50 bg-warning/10";
  return "border-destructive/50 bg-destructive/10";
}
