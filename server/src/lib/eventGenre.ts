import type { Prisma, PrismaClient } from "@prisma/client";

/**
 * An event's genre is an active sub-category of the event's own category (Music -> Bollywood).
 * Platform admins manage genres as sub-categories on the Event categories page.
 */
export class InvalidGenreError extends Error {
  constructor() {
    super("genreId must be an active genre of the event's category");
  }
}

/**
 * undefined: leave unchanged. null or "": clear. An id: must be an active child of categoryId.
 */
export async function resolveGenreId(
  tx: PrismaClient | Prisma.TransactionClient,
  genreId: string | null | undefined,
  categoryId: string | null,
): Promise<string | null | undefined> {
  if (genreId === undefined) return undefined;
  if (genreId === null || genreId.trim() === "") return null;
  if (!categoryId) throw new InvalidGenreError();
  const genre = await tx.eventCategory.findFirst({ where: { id: genreId, active: true, parentCategoryId: categoryId }, select: { id: true } });
  if (!genre) throw new InvalidGenreError();
  return genre.id;
}

/**
 * When an event's category changes, a genre that belongs to the old category no longer fits.
 * Returns { genreId: null } to clear it, or {} when it can stay.
 */
export async function genreAfterCategoryChange(
  tx: PrismaClient | Prisma.TransactionClient,
  eventId: string,
  categoryId: string | null,
): Promise<{ genreId?: null }> {
  const event = await tx.event.findUnique({ where: { id: eventId }, select: { genre: { select: { parentCategoryId: true } } } });
  if (!event?.genre) return {};
  return event.genre.parentCategoryId === categoryId ? {} : { genreId: null };
}
