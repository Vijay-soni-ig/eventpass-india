import { z } from "zod";

/** The most dates one "Repeat" can add, so a typo can't create hundreds of drafts. */
export const MAX_SERIES_OCCURRENCES = 12;

export const repeatSchema = z.object({
  /** Repeat an exhibition (its event comes along), or a standalone event: exactly one of the two. */
  exhibitionId: z.string().min(1).max(64).optional(),
  eventId: z.string().min(1).max(64).optional(),
  /** What the run is called on the public page. Defaults to the source's name. */
  name: z.string().trim().min(2).max(120).optional(),
  occurrences: z
    .array(
      z.object({
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Dates must look like 2027-03-14"),
        /** A different city for this date: a multi-city tour. Blank keeps the source's city. */
        city: z.string().trim().max(120).optional(),
      }),
    )
    .min(1, "Add at least one date")
    .max(MAX_SERIES_OCCURRENCES, `You can add up to ${MAX_SERIES_OCCURRENCES} dates at a time`),
}).refine((value) => Boolean(value.exhibitionId) !== Boolean(value.eventId), { message: "Choose the exhibition or the event to repeat" });

const DAY_MS = 86_400_000;

/** The copy keeps the source's length: a two-day expo repeated stays two days. */
export function copyEndDate(source: { startDate: Date | null; endDate: Date | null }, start: Date): Date | null {
  if (!source.startDate || !source.endDate) return null;
  const days = Math.max(0, Math.round((source.endDate.getTime() - source.startDate.getTime()) / DAY_MS));
  return new Date(start.getTime() + days * DAY_MS);
}

/** A copy in another city says so in its name, so the listings don't show the same title twice. */
export function copyName(base: string, sourceCity: string | null, city: string | null): string {
  if (city && city.trim().toLowerCase() !== (sourceCity ?? "").trim().toLowerCase()) return `${base} – ${city}`.slice(0, 200);
  return base;
}
