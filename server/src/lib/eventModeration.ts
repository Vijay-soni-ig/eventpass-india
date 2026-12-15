import type { EventStatus } from "@prisma/client";
import { prisma } from "./prisma";
import { logAudit } from "./audit";
import { enqueueNotificationIntent } from "./notificationOutboxService";

/**
 * Platform moderation hold. A super admin can take a live event off sale (a scam, a banned item,
 * a complaint that needs a look) without cancelling it or refunding anyone. The event is paused,
 * so listings and checkout already refuse it, and the organizer cannot publish it again until a
 * super admin releases it. Cancelling stays a separate, deliberate step.
 */
export class EventModerationError extends Error {
  constructor(public readonly code: "NOT_FOUND" | "NOT_HOLDABLE" | "ALREADY_HELD" | "NOT_HELD", message: string) {
    super(message);
  }
}

export function eventModerationErrorStatus(err: EventModerationError): number {
  return err.code === "NOT_FOUND" ? 404 : 409;
}

const HOLDABLE: EventStatus[] = ["PUBLISHED", "PAUSED"];

async function notify(kind: "EVENT_HELD_BY_ADMIN" | "EVENT_HOLD_RELEASED", event: { id: string; title: string; organizerId: string | null }, stamp: Date, reason: string | null, actorUserId: string) {
  if (!event.organizerId) return;
  await enqueueNotificationIntent({
    eventKey: `event-moderation:${event.id}:${kind}:${stamp.getTime()}`,
    idempotencyKey: `event-moderation:${event.id}:${kind}:${stamp.getTime()}`,
    eventType: kind,
    entityType: "Event",
    entityId: event.id,
    payload: { organizerId: event.organizerId, eventTitle: event.title, reason: reason ?? "" },
    actorUserId,
  }).catch((error) => console.error(JSON.stringify({ event: "event_moderation_notice_error", message: String(error) })));
}

/** Locks the event row so a hold, a release and an organizer pause never interleave. */
async function lockedEvent(tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0], eventId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "events" WHERE "id" = ${eventId} AND "archivedAt" IS NULL FOR UPDATE`;
  if (rows.length === 0) throw new EventModerationError("NOT_FOUND", "Event not found");
  return tx.event.findUniqueOrThrow({ where: { id: eventId }, select: { id: true, title: true, status: true, organizerId: true, moderationHeldAt: true, moderationPriorStatus: true, exhibition: { select: { id: true, status: true } } } });
}

export async function holdEvent(input: { eventId: string; adminUserId: string; reason: string }) {
  const now = new Date();
  const event = await prisma.$transaction(async (tx) => {
    const current = await lockedEvent(tx, input.eventId);
    if (current.moderationHeldAt) throw new EventModerationError("ALREADY_HELD", "This event is already on hold.");
    if (!HOLDABLE.includes(current.status)) throw new EventModerationError("NOT_HOLDABLE", "Only a published or paused event can be put on hold.");
    await tx.event.update({
      where: { id: current.id },
      data: { status: "PAUSED", moderationHeldAt: now, moderationReason: input.reason, moderationHeldById: input.adminUserId, moderationPriorStatus: current.status },
    });
    if (current.exhibition && current.exhibition.status === "live") {
      await tx.exhibition.update({ where: { id: current.exhibition.id }, data: { status: "paused" } });
    }
    return current;
  });
  await logAudit({ actorUserId: input.adminUserId, action: "event.moderation_hold", entityType: "Event", entityId: event.id, metadata: { reason: input.reason, priorStatus: event.status } });
  await notify("EVENT_HELD_BY_ADMIN", event, now, input.reason, input.adminUserId);
  return { eventId: event.id, status: "PAUSED" as const };
}

export async function releaseEvent(input: { eventId: string; adminUserId: string; note?: string }) {
  const now = new Date();
  const { event, restored } = await prisma.$transaction(async (tx) => {
    const current = await lockedEvent(tx, input.eventId);
    if (!current.moderationHeldAt) throw new EventModerationError("NOT_HELD", "This event is not on hold.");
    // Back to where it was; an event that was already paused stays paused for its organizer to reopen.
    const restored: EventStatus = current.moderationPriorStatus === "PUBLISHED" ? "PUBLISHED" : "PAUSED";
    await tx.event.update({
      where: { id: current.id },
      data: { status: restored, moderationHeldAt: null, moderationReason: null, moderationHeldById: null, moderationPriorStatus: null },
    });
    if (restored === "PUBLISHED" && current.exhibition && current.exhibition.status === "paused") {
      await tx.exhibition.update({ where: { id: current.exhibition.id }, data: { status: "live" } });
    }
    return { event: current, restored };
  });
  await logAudit({ actorUserId: input.adminUserId, action: "event.moderation_release", entityType: "Event", entityId: event.id, metadata: { restoredStatus: restored, note: input.note ?? null } });
  await notify("EVENT_HOLD_RELEASED", event, now, input.note ?? null, input.adminUserId);
  return { eventId: event.id, status: restored };
}

export async function isEventHeld(eventId: string | null | undefined): Promise<boolean> {
  if (!eventId) return false;
  const row = await prisma.event.findUnique({ where: { id: eventId }, select: { moderationHeldAt: true } });
  return !!row?.moderationHeldAt;
}

export const EVENT_HELD_MESSAGE = "This event is on hold by the ExhibitTix team. Contact support to have it reviewed; it can't be reopened until then.";
