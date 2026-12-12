import type { Prisma, PrismaClient } from "@prisma/client";

export class InvalidEventFormatError extends Error {
  constructor() {
    super("formatId must reference an active event format");
  }
}

/**
 * The format to store on an event. It must be active, or already be the event's format (an admin
 * archiving a format must not make the event's other fields unsavable).
 * undefined leaves it unchanged; null or "" clears it.
 */
export async function resolveEventFormatId(
  tx: PrismaClient | Prisma.TransactionClient,
  formatId: string | null | undefined,
  eventId?: string,
): Promise<string | null | undefined> {
  if (formatId === undefined) return undefined;
  if (formatId === null || formatId.trim() === "") return null;
  const found = await tx.eventFormat.findFirst({
    where: { id: formatId, OR: [{ active: true }, ...(eventId ? [{ events: { some: { id: eventId } } }] : [])] },
    select: { id: true },
  });
  if (!found) throw new InvalidEventFormatError();
  return found.id;
}
