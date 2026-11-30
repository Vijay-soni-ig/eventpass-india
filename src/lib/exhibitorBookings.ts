import type { Participation } from "@/hooks/exhibitor/useParticipations";

/**
 * A booking is "past" once its exhibition has ended, or when it was cancelled or
 * rejected (nothing left to do). Everything else is still upcoming or in progress.
 */
export function isPastBooking(participation: Pick<Participation, "status" | "exhibition">, now: Date = new Date()): boolean {
  if (participation.status === "cancelled" || participation.status === "rejected") return true;
  const end = participation.exhibition?.endDate ?? participation.exhibition?.startDate;
  if (!end) return false;
  const endDate = new Date(end);
  if (Number.isNaN(endDate.getTime())) return false;
  // Exhibitions are date-based: treat the whole end day as still running.
  endDate.setHours(23, 59, 59, 999);
  return endDate.getTime() < now.getTime();
}

/** Status shown on the card: a confirmed booking whose exhibition is over reads "completed". */
export function displayBookingStatus(participation: Pick<Participation, "status" | "exhibition">, now: Date = new Date()): string {
  return participation.status === "confirmed" && isPastBooking(participation, now) ? "completed" : participation.status;
}

export function groupBookings<T extends Pick<Participation, "status" | "exhibition">>(items: T[], now: Date = new Date()) {
  const upcoming: T[] = [];
  const past: T[] = [];
  for (const item of items) (isPastBooking(item, now) ? past : upcoming).push(item);
  const byStart = (a: T, b: T) => new Date(a.exhibition?.startDate ?? 0).getTime() - new Date(b.exhibition?.startDate ?? 0).getTime();
  return { upcoming: upcoming.sort(byStart), past: past.sort((a, b) => byStart(b, a)) };
}
