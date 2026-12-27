import { randomUUID } from "crypto";
import type { Prisma } from "@prisma/client";
import { copyHallInTx } from "./eventSeats";

/** What copyEventInTx reads from the source event. */
export const EVENT_COPY_INCLUDE = {
  languages: { select: { id: true } },
  moduleEnablements: { select: { moduleType: true } },
  ticketTypes: { where: { status: { not: "ARCHIVED" } }, orderBy: { sortOrder: "asc" } },
  exhibition: { select: { id: true } },
} satisfies Prisma.EventInclude;

export type EventToCopy = Prisma.EventGetPayload<{ include: typeof EVENT_COPY_INCLUDE }>;

/**
 * Copies a standalone event as a DRAFT in the same organizer: page content, settings, modules, the hall with its seats, and ticket types
 * (sold and held numbers start at zero, since those live in tickets, orders and reservations, none of which are
 * copied). Not copied: registrations, orders, tickets, promo codes, participants, sponsors, speakers, sessions,
 * leads, analytics, slug.
 *
 * Dates are the caller's: a plain "Copy" clears them (they belong to the old edition), while "Repeat" gives each
 * copy its own date and moves every ticket type's sale window by the same number of days (`shiftMs`).
 */
export async function copyEventInTx(
  tx: Prisma.TransactionClient,
  source: EventToCopy,
  options: { ownerId: string; title: string; startDate: Date | null; endDate: Date | null; city: string | null; shiftMs?: number },
) {
  // The venue may have been archived since; keep it only while it is still usable by this organizer.
  const venueId = source.venueId
    ? (await tx.venue.findFirst({ where: { id: source.venueId, organizerId: source.organizerId, status: "active", archivedAt: null }, select: { id: true } }))?.id ?? null
    : null;
  const shift = (at: Date | null) => (options.shiftMs === undefined || !at ? null : new Date(at.getTime() + options.shiftMs));

  const created = await tx.event.create({
    data: {
      organizerId: source.organizerId,
      ownerId: options.ownerId,
      title: options.title.slice(0, 200),
      description: source.description,
      eventType: source.eventType,
      categoryId: source.categoryId,
      genreId: source.genreId,
      formatId: source.formatId,
      attendanceMode: source.attendanceMode,
      ...(source.languages.length ? { languages: { connect: source.languages.map((l) => ({ id: l.id })) } } : {}),
      status: "DRAFT",
      visibility: source.visibility,
      startDate: options.startDate,
      endDate: options.endDate,
      startTime: source.startTime,
      endTime: source.endTime,
      timezone: source.timezone,
      venueId,
      venue: source.venue,
      city: options.city,
      coverImageUrl: source.coverImageUrl,
      seoTitle: source.seoTitle,
      seoDescription: source.seoDescription,
      seoImageUrl: source.seoImageUrl,
      refundPolicy: source.refundPolicy,
      refundCutoffHours: source.refundCutoffHours,
      ageLimit: source.ageLimit,
      transitInfo: source.transitInfo,
      parkingInfo: source.parkingInfo,
      terms: source.terms,
      ticketProcessingFeePaidBy: source.ticketProcessingFeePaidBy,
      stallProcessingFeePaidBy: source.stallProcessingFeePaidBy,
    },
  });
  if (source.moduleEnablements.length > 0) {
    await tx.eventModuleEnablement.createMany({
      data: source.moduleEnablements.map(({ moduleType }) => ({ eventId: created.id, moduleType })),
    });
  }
  if (source.ticketTypes.length > 0) {
    const typeIds = new Map(source.ticketTypes.map((t) => [t.id, randomUUID()]));
    await tx.eventTicketType.createMany({
      data: source.ticketTypes.map((t) => ({
        id: typeIds.get(t.id)!,
        eventId: created.id,
        name: t.name,
        description: t.description,
        price: t.price,
        currency: t.currency,
        capacity: t.capacity,
        maxPerOrder: t.maxPerOrder,
        maxPerAttendee: t.maxPerAttendee,
        saleStartsAt: shift(t.saleStartsAt),
        saleEndsAt: shift(t.saleEndsAt),
        accessZones: t.accessZones,
        lowStockPercent: t.lowStockPercent,
        status: t.status,
        sortOrder: t.sortOrder,
      })),
    });
    // Without its seats a seated ticket type would sell as a plain one, with nobody choosing a seat.
    await copyHallInTx(tx, source.id, created.id, typeIds);
  }
  return created;
}
