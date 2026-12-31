import { BadgeIndianRupee, Briefcase, Building2, Camera, Car, Cpu, Drama, Gem, HeartPulse, Leaf, Lightbulb, Music, Palette, PawPrint, Shirt, ShoppingBag, Sparkles, Ticket, Trophy, Utensils, type LucideIcon } from "lucide-react";
import type { Exhibition } from "@/types/exhibitor";
import { localDateString, presetRange } from "@/lib/eventDateFilters";

/** Event days are stored as dates, so they are read in UTC wherever the visitor is: "Sat, 9 Jan". */
export function eventDayLabel(value: string | null | undefined, withYear = false): string {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "Date to be announced";
  return date.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" }).replace(/(\w{3}), (\d+ \w+),/, "$1, $2");
}

const ICONS: Array<[LucideIcon, RegExp]> = [
  [Music, /music|concert|festival/i],
  [Utensils, /food|beverage|culinary/i],
  [Shirt, /fashion|apparel|textile|handloom/i],
  [Sparkles, /beauty|spiritual/i],
  [Gem, /jewel/i],
  [Cpu, /tech|science|software|electronics|esport|gaming/i],
  [Lightbulb, /educat|career|workshop|book|learn/i],
  [Trophy, /sport|fitness/i],
  [Drama, /comedy|theatre|film|entertain/i],
  [Palette, /art|design|craft|culture|heritage/i],
  [HeartPulse, /health|medic|wellness/i],
  [Car, /auto|travel|logistic/i],
  [Leaf, /agri|farm|environment|nature|energy/i],
  [Building2, /estate|construction|interior|home/i],
  [Camera, /photo/i],
  [PawPrint, /pet|animal/i],
  [ShoppingBag, /retail|shopping|kids/i],
  [BadgeIndianRupee, /finance|insurance/i],
  [Briefcase, /business|network|confer|seminar|industry|manufactur/i],
];

export function categoryIcon(name: string): LucideIcon {
  return ICONS.find(([, pattern]) => pattern.test(name))?.[0] ?? Ticket;
}

/** Colour blocks in the order they are used; a longer list starts again. */
export const TILE_COLOURS = ["bg-tile-1", "bg-tile-2", "bg-tile-3", "bg-tile-4", "bg-tile-5", "bg-tile-6"] as const;
export const tileColour = (index: number) => TILE_COLOURS[index % TILE_COLOURS.length];

export type WhenFilter = "weekend" | "week" | "month" | "all";

export function isOn(event: Pick<Exhibition, "startDate" | "endDate">, from: string, to: string): boolean {
  if (!event.startDate) return false;
  const start = event.startDate.slice(0, 10);
  return start <= to && (event.endDate ?? event.startDate).slice(0, 10) >= from;
}

/** Events still to come (one that is on today counts until its last day is over), soonest first. */
export function comingEvents(events: Exhibition[], now = new Date()): Exhibition[] {
  const today = localDateString(now);
  return events
    .filter((e) => e.startDate && (e.endDate ?? e.startDate).slice(0, 10) >= today)
    .sort((a, b) => a.startDate!.localeCompare(b.startDate!));
}

export function eventsWhen(events: Exhibition[], when: WhenFilter, now = new Date()): Exhibition[] {
  if (when === "all") return events;
  const { dateFrom, dateTo } = presetRange(when, now);
  return events.filter((e) => isOn(e, dateFrom, dateTo));
}

/** The row opens on the weekend, or on the first wider range that has anything, so it never greets anyone with nothing. */
export function firstUsefulFilter(events: Exhibition[], now = new Date()): WhenFilter {
  return (["weekend", "week", "month"] as const).find((when) => eventsWhen(events, when, now).length > 0) ?? "all";
}

/** The full list behind the chosen chip. */
export function whenListPath(when: WhenFilter, city: string | null, now = new Date()): string {
  const query = new URLSearchParams();
  if (city) query.set("city", city);
  if (when !== "all") {
    const range = presetRange(when, now);
    query.set("dateFrom", range.dateFrom);
    query.set("dateTo", range.dateTo);
  }
  const text = query.toString();
  return text ? `/events?${text}` : "/events";
}
