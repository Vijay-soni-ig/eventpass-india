import type { Prisma, PrismaClient } from "@prisma/client";

export const MAX_EVENT_LANGUAGES = 20;

export class InvalidEventLanguageError extends Error {
  constructor() {
    super("languageIds must reference active event languages");
  }
}

/**
 * The languages to store on an event, deduplicated. Each must be active, or already on the event
 * (an admin archiving a language must not make the event's other fields unsavable).
 * undefined leaves the event's languages unchanged.
 */
export async function resolveEventLanguageIds(
  tx: PrismaClient | Prisma.TransactionClient,
  languageIds: string[] | undefined,
  eventId?: string,
): Promise<string[] | undefined> {
  if (languageIds === undefined) return undefined;
  const ids = [...new Set(languageIds)];
  if (ids.length === 0) return [];
  const found = await tx.eventLanguage.findMany({
    where: {
      id: { in: ids },
      OR: [{ active: true }, ...(eventId ? [{ events: { some: { id: eventId } } }] : [])],
    },
    select: { id: true },
  });
  if (found.length !== ids.length) throw new InvalidEventLanguageError();
  return ids;
}
