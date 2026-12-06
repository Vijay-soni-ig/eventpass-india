import { Prisma } from "@prisma/client";
import type { EventRegistration } from "@prisma/client";
import { prisma } from "./prisma";
import { logAudit } from "./audit";
import { enqueueRegistrationNotification } from "./registrationNotificationService";

/**
 * Move waitlisted registrations into any free seats, oldest first.
 *
 * Waitlisted rows never count against capacity, so the free seat count is
 * capacity minus PENDING/CONFIRMED rows. The per-event settings row is locked
 * (the same serialization point public registration uses) so a promotion cannot
 * race a new registration for the same seat. A promoted person becomes PENDING
 * when the event needs approval, otherwise CONFIRMED.
 *
 * Call this after anything that can free a seat: a cancellation or a capacity
 * increase. It is safe to call at any time; with no free seat it does nothing.
 */
export async function promoteWaitlist(eventId: string, actorUserId: string | null = null): Promise<EventRegistration[]> {
  const promoted = await prisma.$transaction(async (tx) => {
    const exists = await tx.eventRegistration.count({ where: { eventId, status: "WAITLISTED" } });
    if (exists === 0) return [];

    await tx.$queryRaw(Prisma.sql`SELECT id FROM event_registration_settings WHERE "eventId" = ${eventId} FOR UPDATE`);
    const settings = await tx.eventRegistrationSettings.findUnique({ where: { eventId } });
    if (!settings) return [];

    let free: number | undefined;
    if (settings.capacity !== null) {
      const used = await tx.eventRegistration.count({ where: { eventId, status: { in: ["PENDING", "CONFIRMED"] } } });
      free = settings.capacity - used;
      if (free <= 0) return [];
    }

    const queue = await tx.eventRegistration.findMany({
      where: { eventId, status: "WAITLISTED" },
      orderBy: [{ registeredAt: "asc" }, { id: "asc" }],
      take: free,
    });

    const status = settings.requiresApproval ? "PENDING" : "CONFIRMED";
    const moved: EventRegistration[] = [];
    for (const row of queue) {
      const result = await tx.eventRegistration.updateMany({
        where: { id: row.id, status: "WAITLISTED" },
        data: { status, confirmedAt: status === "CONFIRMED" ? new Date() : null },
      });
      if (result.count === 1) moved.push(await tx.eventRegistration.findUniqueOrThrow({ where: { id: row.id } }));
    }
    return moved;
  });

  if (promoted.length === 0) return promoted;

  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { title: true } });
  for (const registration of promoted) {
    await logAudit({
      actorUserId,
      action: "eventRegistration.promotedFromWaitlist",
      entityType: "EventRegistration",
      entityId: registration.id,
      metadata: { eventId, status: registration.status },
    });
    if (registration.userId && event) {
      void enqueueRegistrationNotification({
        type: registration.status === "CONFIRMED" ? "REGISTRATION_CONFIRMED" : "REGISTRATION_SUBMITTED",
        registrationId: registration.id,
        userId: registration.userId,
        eventId,
        eventTitle: event.title,
        status: registration.status,
        promotedFromWaitlist: true,
        actorUserId,
      }).catch(() => undefined);
    }
  }
  return promoted;
}
