import { z } from "zod";
import { Prisma } from "@prisma/client";

/**
 * How an exhibitor wants their stall to look in the 3D hall: walls, counter, screen and banner. They send a design,
 * the organizer approves it or sends it back with a note, and visitors only ever see the approved one. While a
 * changed design waits for review the approved one stays in the hall.
 */

export const BOOTH_TEXT_LIMIT = 40;

const colour = z.string().trim().regex(/^#[0-9a-f]{6}$/i, "Pick a colour").transform((value) => value.toLowerCase());
/** One line of words; an empty one means the company name is shown. */
const words = z
  .string()
  .transform((value) => value.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069\s]+/gu, " ").trim())
  .pipe(z.string().max(BOOTH_TEXT_LIMIT, `Keep the words under ${BOOTH_TEXT_LIMIT} characters`))
  .nullish()
  .transform((value) => value || null);

export const boothDesignSchema = z
  .object({
    wallColor: colour,
    counter: z.enum(["none", "back", "front"]),
    counterColor: colour,
    screen: z.boolean(),
    screenColor: colour,
    screenText: words,
    banner: z.enum(["none", "left", "right"]),
    bannerColor: colour,
    bannerText: words,
  })
  .strict();

export type BoothDesignInput = z.infer<typeof boothDesignSchema>;

/** The part of an approved design that visitors' maps are drawn from: nothing for what the stall does not have. */
export interface PublicBoothDesign {
  wallColor: string;
  counter?: { at: "back" | "front"; color: string };
  screen?: { color: string; text: string | null };
  banner?: { at: "left" | "right"; color: string; text: string | null };
}

/** Reads a stored design; null when it cannot be read, so one bad row never breaks a hall's map. */
export function publicBoothDesign(stored: unknown): PublicBoothDesign | null {
  const parsed = boothDesignSchema.safeParse(stored);
  if (!parsed.success) return null;
  const d = parsed.data;
  return {
    wallColor: d.wallColor,
    ...(d.counter === "none" ? {} : { counter: { at: d.counter, color: d.counterColor } }),
    ...(d.screen ? { screen: { color: d.screenColor, text: d.screenText } } : {}),
    ...(d.banner === "none" ? {} : { banner: { at: d.banner, color: d.bannerColor, text: d.bannerText } }),
  };
}

/** What both sides see of a design; the organizer sends `version` back so they never decide on one they have not seen. */
export const boothDesignSelect = {
  design: true, status: true, version: true, submittedAt: true, reviewNote: true, reviewedAt: true, approvedDesign: true,
} satisfies Prisma.BoothDesignSelect;

/** Null when there is none, or it was removed. */
export function boothDesignView(row: Prisma.BoothDesignGetPayload<{ select: typeof boothDesignSelect }> | null) {
  if (!row || row.design === null) return null;
  const { approvedDesign, ...rest } = row;
  return { ...rest, inHall: approvedDesign !== null };
}

/**
 * "approved" and "changes_requested" answer a design that waits; "taken_out" empties the hall of one that was already
 * decided on. They are apart so that a colleague's late "ask for changes" never takes out what was just approved.
 */
export const reviewBoothDesignSchema = z
  .object({
    decision: z.enum(["approved", "changes_requested", "taken_out"]),
    version: z.number().int().min(1),
    note: z.string().trim().max(500, "Keep the note under 500 characters").optional(),
  })
  .strict()
  .refine((value) => value.decision === "approved" || !!value.note, { message: "Say what should change" });

/** The day after an event ends its hall no longer changes. */
export function eventIsOver(exhibition: { endDate: Date | null; event: { endDate: Date | null } | null }, now = new Date()): boolean {
  const end = exhibition.event?.endDate ?? exhibition.endDate;
  return !!end && end.getTime() + 24 * 60 * 60 * 1000 < now.getTime();
}
