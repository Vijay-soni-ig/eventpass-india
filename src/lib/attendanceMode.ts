/** Where an event happens: at a venue, online only, or both. */
export type AttendanceMode = "IN_PERSON" | "ONLINE" | "HYBRID";

export const ATTENDANCE_OPTIONS: Array<{ value: AttendanceMode; label: string }> = [
  { value: "IN_PERSON", label: "In person" },
  { value: "ONLINE", label: "Online" },
  { value: "HYBRID", label: "In person and online" },
];

/** What the visitor filter offers: hybrid events match both, so they need no choice of their own. */
export const ATTENDANCE_FILTERS = [
  { value: "in_person", label: "In person" },
  { value: "online", label: "Online" },
] as const;

/**
 * The place line for cards and the event page: the venue and city for an in-person event,
 * "Online" for an online one, and the venue plus "Also online" for a hybrid one.
 */
export function eventPlaceLabel(
  event: { attendanceMode?: AttendanceMode | null; venue: string | null; city: string | null },
  fallback: string,
): string {
  if (event.attendanceMode === "ONLINE") return "Online";
  const lead = event.venue ?? (event.attendanceMode === "HYBRID" ? "" : fallback);
  const place = [lead, event.city ?? ""].filter(Boolean).join(", ");
  if (event.attendanceMode === "HYBRID") return place ? `${place} · Also online` : "Also online";
  return place;
}
