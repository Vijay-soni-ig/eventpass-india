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

export interface BookingNextAction<T> {
  participation: T;
  title: string;
  detail: string;
  action: string;
}

/**
 * The bookings that are waiting on the exhibitor, most pressing first: a started payment,
 * then reserved stalls (whose hold runs out soonest first), then approvals with no stall yet.
 * Applications waiting on the organizer are counted separately, since there is nothing to do.
 */
export function bookingNextActions<T extends Pick<Participation, "status" | "exhibition" | "holdExpiresAt">>(
  items: T[],
  now: Date = new Date()
): { actions: BookingNextAction<T>[]; awaitingReview: number } {
  const live = items.filter((item) => !isPastBooking(item, now));
  const name = (item: T) => item.exhibition?.name ?? "your exhibition";
  const holdTime = (item: T) => (item.holdExpiresAt ? new Date(item.holdExpiresAt).getTime() : Number.POSITIVE_INFINITY);
  const actions: BookingNextAction<T>[] = [
    ...live.filter((item) => item.status === "payment_pending").map((item) => ({
      participation: item,
      title: `Finish paying for ${name(item)}`,
      detail: "Your stall is confirmed only once the payment goes through.",
      action: "Finish payment",
    })),
    ...live
      .filter((item) => item.status === "stall_reserved")
      .sort((a, b) => holdTime(a) - holdTime(b))
      .map((item) => ({
        participation: item,
        title: `Book your reserved stall at ${name(item)}`,
        detail: "The stall is held for you for a limited time. Review the booking and pay to keep it.",
        action: "Review booking",
      })),
    ...live.filter((item) => item.status === "approved").map((item) => ({
      participation: item,
      title: `Choose your stall at ${name(item)}`,
      detail: "The organizer approved your application. Pick a stall to continue.",
      action: "Choose stall",
    })),
  ];
  return { actions, awaitingReview: live.filter((item) => item.status === "applied").length };
}
