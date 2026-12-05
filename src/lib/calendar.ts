// "Add to calendar" as a plain client-generated .ics file or a Google Calendar link.
// No calendar-provider integration exists or is needed.
//
// Event and Exhibition dates are date-only (@db.Date, no time of day), so entries are
// all-day: DTSTART;VALUE=DATE with an exclusive DTEND the day after the last day.

export interface CalendarEventInput {
  id: string;
  title: string;
  venue: string | null;
  city: string | null;
  startDate: string | null;
  endDate: string | null;
  /** Optional "HH:mm" times in `timezone` (default Asia/Kolkata); without a start time the entry is all-day. */
  startTime?: string | null;
  endTime?: string | null;
  timezone?: string | null;
  /** Absolute URL of the public event page or the ticket, added to the description. */
  url?: string;
}

/** "2026-12-12T00:00:00.000Z" → "20261212" (date part only, no time-zone shift). */
function icsDay(value: string): string {
  return value.slice(0, 10).replace(/-/g, "");
}

function nextDay(value: string): string {
  const date = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10).replace(/-/g, "");
}

function escapeIcs(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, " ");
}

function stamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
}

export function buildEventIcs(event: CalendarEventInput, now = new Date()): string | null {
  if (!event.startDate) return null;
  const last = event.endDate ?? event.startDate;
  const location = [event.venue, event.city].filter(Boolean).join(", ");
  const tzid = event.timezone || "Asia/Kolkata";
  const clock = (time: string) => `${time.replace(":", "")}00`;
  // Timed entry: local time in the event's timezone. A missing end time defaults to the start time.
  const timed = event.startTime
    ? [
        `DTSTART;TZID=${tzid}:${icsDay(event.startDate)}T${clock(event.startTime)}`,
        `DTEND;TZID=${tzid}:${icsDay(last)}T${clock(event.endTime ?? event.startTime)}`,
      ]
    : [`DTSTART;VALUE=DATE:${icsDay(event.startDate)}`, `DTEND;VALUE=DATE:${nextDay(last)}`];
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//ExhibitTix//Event//EN",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${event.id}@exhibittix.com`,
    `DTSTAMP:${stamp(now)}`,
    ...timed,
    `SUMMARY:${escapeIcs(event.title)}`,
    location ? `LOCATION:${escapeIcs(location)}` : "",
    event.url ? `URL:${event.url}` : "",
    event.url ? `DESCRIPTION:${escapeIcs(`Your ticket and event details: ${event.url}`)}` : "",
    "END:VEVENT",
    "END:VCALENDAR",
  ]
    .filter(Boolean)
    .join("\r\n");
}

export function googleCalendarUrl(event: CalendarEventInput): string | null {
  if (!event.startDate) return null;
  const last = event.endDate ?? event.startDate;
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: event.title,
    dates: `${icsDay(event.startDate)}/${nextDay(last)}`,
  });
  const location = [event.venue, event.city].filter(Boolean).join(", ");
  if (location) params.set("location", location);
  if (event.url) params.set("details", `Your ticket and event details: ${event.url}`);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export function downloadEventIcs(event: CalendarEventInput) {
  const ics = buildEventIcs(event);
  if (!ics) return;
  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${event.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "event"}.ics`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/** Kept for the legacy exhibition page. */
export function downloadExhibitionIcs(exhibition: {
  id: string;
  name: string;
  venue: string | null;
  city: string | null;
  startDate: string | null;
  endDate: string | null;
}) {
  downloadEventIcs({ ...exhibition, title: exhibition.name });
}
