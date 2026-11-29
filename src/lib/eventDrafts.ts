import type { EventRecord } from "@/hooks/useEvents";

// An Event is a draft while status === "DRAFT" (the existing Events table; no
// separate draft store). A draft may be saved with only a title. Everything
// below is what the SERVER requires before it will publish — mirrors
// assertEventPublishReady() in server/src/routes/events.ts, which remains the
// authority: this only lets the UI show organizers what is still missing.
export interface PublishGap {
  key: "title" | "startDate" | "endDate" | "venue" | "city";
  label: string;
}

type DraftFields = Pick<EventRecord, "title" | "startDate" | "endDate" | "venue" | "city">;

export function getPublishGaps(event: DraftFields): PublishGap[] {
  const gaps: PublishGap[] = [];
  if (!event.title?.trim()) gaps.push({ key: "title", label: "Event title" });
  if (!event.startDate) gaps.push({ key: "startDate", label: "Start date" });
  if (!event.endDate) gaps.push({ key: "endDate", label: "End date" });
  if (!event.venue?.trim()) gaps.push({ key: "venue", label: "Venue" });
  if (!event.city?.trim()) gaps.push({ key: "city", label: "City" });
  return gaps;
}

export function isDraft(event: Pick<EventRecord, "status" | "archivedAt">): boolean {
  return event.status === "DRAFT" && !event.archivedAt;
}
