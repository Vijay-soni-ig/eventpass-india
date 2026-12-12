import { tagLink } from "@/lib/trafficSource";

/** The facts about an event that a social post is built from. */
export interface SocialEvent {
  id: string;
  title: string;
  description?: string | null;
  startDate: string | null;
  endDate?: string | null;
  /** "HH:mm", 24 hour. */
  startTime?: string | null;
  venue?: string | null;
  city?: string | null;
  coverImageUrl?: string | null;
  category?: string | null;
  /** Only an online event has no place to name. */
  online?: boolean;
}

export const SOCIAL_PLATFORMS = [
  { value: "instagram", label: "Instagram" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "facebook", label: "Facebook" },
  { value: "linkedin", label: "LinkedIn" },
  { value: "x", label: "X" },
] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number]["value"];

export const POSTER_FORMATS = [
  { value: "square", label: "Square post", hint: "Instagram, Facebook, LinkedIn", width: 1080, height: 1080 },
  { value: "story", label: "Story", hint: "Instagram and WhatsApp status", width: 1080, height: 1920 },
  { value: "wide", label: "Wide", hint: "Link previews, X, email", width: 1200, height: 630 },
] as const;
export type PosterFormat = (typeof POSTER_FORMATS)[number]["value"];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function parseDay(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function timeText(time: string | null | undefined): string | null {
  const match = time ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time) : null;
  if (!match) return null;
  const hour = Number(match[1]);
  return `${hour % 12 === 0 ? 12 : hour % 12}:${match[2]} ${hour >= 12 ? "pm" : "am"}`;
}

/** "Sat, 14 Mar 2027 at 10:00 am", "14 to 16 Mar 2027", or "" when the date is not known. */
export function whenText(event: Pick<SocialEvent, "startDate" | "endDate" | "startTime">): string {
  const start = parseDay(event.startDate);
  if (!start) return "";
  const end = parseDay(event.endDate);
  const day = (date: Date, withWeekday: boolean) => `${withWeekday ? `${WEEKDAYS[date.getUTCDay()]}, ` : ""}${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
  const sameDay = !end || end.getTime() === start.getTime();
  if (sameDay) {
    const time = timeText(event.startTime);
    return `${day(start, true)} ${start.getUTCFullYear()}${time ? ` at ${time}` : ""}`;
  }
  const sameMonth = end.getUTCMonth() === start.getUTCMonth() && end.getUTCFullYear() === start.getUTCFullYear();
  return sameMonth
    ? `${start.getUTCDate()} to ${end.getUTCDate()} ${MONTHS[end.getUTCMonth()]} ${end.getUTCFullYear()}`
    : `${day(start, false)} to ${day(end, false)} ${end.getUTCFullYear()}`;
}

/** "Hall A, Pune", "Pune", "Online", or "". */
export function placeText(event: Pick<SocialEvent, "venue" | "city" | "online">): string {
  if (event.online) return "Online";
  return [event.venue, event.city].map((part) => part?.trim()).filter(Boolean).join(", ");
}

function hashtag(word: string): string | null {
  const cleaned = word.replace(/[^A-Za-z0-9]+/g, "");
  return cleaned.length >= 2 ? `#${cleaned}` : null;
}

/** A few hashtags from the city, the category and the event name, no repeats. */
export function hashtagsFor(event: Pick<SocialEvent, "title" | "city" | "category">, max = 5): string[] {
  const parts = [event.city, event.category, event.title].filter((value): value is string => Boolean(value?.trim()));
  const tags: string[] = [];
  for (const part of parts) {
    const tag = hashtag(part.split(/\s+/).map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(""));
    if (tag && tag.length <= 30 && !tags.some((existing) => existing.toLowerCase() === tag.toLowerCase())) tags.push(tag);
  }
  return tags.slice(0, max);
}

/** The first sentence of the description, short enough for a post. */
export function blurb(description: string | null | undefined, max = 140): string {
  const text = (description ?? "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  const sentence = /^.*?[.!?](\s|$)/.exec(text)?.[0].trim() ?? text;
  return sentence.length <= max ? sentence : `${sentence.slice(0, max - 1).trimEnd()}…`;
}

/** X counts every link as 23 characters, whatever its length. */
const X_LIMIT = 280;
const X_LINK_LENGTH = 23;

/**
 * The caption for one platform, with the event link tagged for it so sales can be traced back.
 * Instagram does not make links in a caption tappable, so it points to the link in the bio instead.
 */
export function buildCaption(platform: SocialPlatform, event: SocialEvent, eventUrl: string): string {
  const url = tagLink(eventUrl, platform);
  const when = whenText(event);
  const place = placeText(event);
  const facts = [when && `📅 ${when}`, place && `📍 ${place}`].filter(Boolean);
  const about = blurb(event.description);
  const tags = hashtagsFor(event);

  switch (platform) {
    case "instagram":
      return [event.title, "", ...facts, ...(about ? ["", about] : []), "", "Tickets: link in bio 👆", "", tags.join(" ")].join("\n").trim();
    case "whatsapp":
      return [`*${event.title}*`, ...facts, ...(about ? ["", about] : []), "", `Book here: ${url}`].join("\n");
    case "facebook":
      return [event.title, ...facts, ...(about ? ["", about] : []), "", `Get tickets: ${url}`].join("\n");
    case "linkedin":
      return [
        `${event.title} is coming up${place ? ` in ${event.online ? "an online session" : event.city?.trim() || place}` : ""}.`,
        ...(about ? ["", about] : []),
        "",
        ...facts,
        "",
        `Register: ${url}`,
        "",
        tags.slice(0, 3).join(" "),
      ].join("\n").trim();
    case "x": {
      const tail = `${when ? `${when}. ` : ""}${tags.slice(0, 2).join(" ")}`.trim();
      const fixed = `\n${tail ? `${tail}\n` : ""}`.length + X_LINK_LENGTH + 1;
      const room = Math.max(20, X_LIMIT - fixed);
      const title = event.title.length > room ? `${event.title.slice(0, room - 1).trimEnd()}…` : event.title;
      return `${title}\n${tail ? `${tail}\n` : ""}${url}`;
    }
  }
}

/** Length as X counts it: every link is 23 characters. */
export function xLength(text: string): number {
  return text.replace(/https?:\/\/\S+/g, "x".repeat(X_LINK_LENGTH)).length;
}

/** Breaks text into lines no wider than maxWidth, by words; a line that is still too long is cut with an ellipsis, and so is the last line when there are more words than maxLines. */
export function wrapLines(text: string, maxWidth: number, maxLines: number, measure: (value: string) => number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (measure(candidate) <= maxWidth || !current) current = candidate;
    else { lines.push(current); current = word; }
  }
  if (current) lines.push(current);
  const clipped = lines.slice(0, maxLines);
  if (lines.length > maxLines || clipped.some((line) => measure(line) > maxWidth)) {
    return clipped.map((line, index) => {
      const last = index === clipped.length - 1 && lines.length > maxLines;
      let out = last ? `${line}…` : line;
      while (out.length > 1 && measure(out) > maxWidth) out = `${out.slice(0, -2).trimEnd()}…`;
      return out;
    });
  }
  return clipped;
}

/** A file name for a downloaded poster. */
export function posterFileName(title: string, format: PosterFormat): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "event";
  return `${slug}-${format}.png`;
}
