import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { logAudit } from "./audit";
import { enqueueNotificationIntent } from "./notificationOutboxService";

/**
 * An organizer's note to the people attached to one of their events: everyone still holding a valid ticket
 * (checked in counts, so updates reach people during a multi-day event) and confirmed registrations.
 *
 * It goes out under the platform's name, so it is held to hard limits: published or paused events only, no links
 * (a link in a note from "ExhibitTix" is how phishing would travel), a small number of notes per event per day,
 * and an audit record of who sent what. Recipients can switch these emails off with the unsubscribe link.
 */
export const MESSAGE_DAILY_LIMIT = 3;
export const MESSAGE_SUBJECT_MAX = 100;
export const MESSAGE_BODY_MAX = 1500;
const DAY_MS = 24 * 60 * 60_000;
const ENQUEUE_BATCH = 25;
const ENQUEUE_ATTEMPTS = 3;

export class EventMessageError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// A scheme, "www.", or any word.word where the part after the dot is letters only (shop.in, bit.ly/x, evil.shop).
// Times and numbers such as "9.30 am" and "gate 2." are not matched.
const LINK_PATTERN = /(https?:\/\/|www\.|\b[a-z0-9-]+\.[a-z]{2,}\b)/i;

export function findLink(text: string): boolean {
  return LINK_PATTERN.test(text);
}

/** Everyone the note would reach, once each. */
export async function eventMessageAudience(eventId: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ user_id: string }>>(Prisma.sql`
    SELECT DISTINCT h.user_id FROM (
      SELECT t.user_id FROM event_tickets t WHERE t.event_id = ${eventId} AND t.status IN ('ACTIVE', 'USED')
      UNION
      SELECT b."buyerUserId" FROM ticket_bookings b JOIN exhibitions x ON x.id = b."exhibitionId"
       WHERE x."eventId" = ${eventId} AND b."buyerUserId" IS NOT NULL AND b."paymentStatus" IN ('paid', 'partially_refunded')
      UNION
      SELECT r."userId" FROM event_registrations r WHERE r."eventId" = ${eventId} AND r.status = 'CONFIRMED' AND r."userId" IS NOT NULL
    ) h WHERE h.user_id IS NOT NULL`);
  return rows.map((row) => row.user_id);
}

export async function sendEventMessage(params: {
  eventId: string;
  senderUserId: string;
  subject: string;
  body: string;
  now?: Date;
}) {
  const now = params.now ?? new Date();
  const subject = params.subject.trim();
  const body = params.body.trim();
  if (!subject || !body) throw new EventMessageError(400, "Write a subject and a message.");
  if (subject.length > MESSAGE_SUBJECT_MAX) throw new EventMessageError(400, `The subject can be at most ${MESSAGE_SUBJECT_MAX} characters.`);
  if (body.length > MESSAGE_BODY_MAX) throw new EventMessageError(400, `The message can be at most ${MESSAGE_BODY_MAX} characters.`);
  if (findLink(subject) || findLink(body)) {
    throw new EventMessageError(400, "Links aren't allowed in these messages. Say where to find the details, for example on the event page.");
  }

  const event = await prisma.event.findUnique({
    where: { id: params.eventId },
    select: { id: true, title: true, status: true, archivedAt: true, moderationHeldAt: true, organizer: { select: { name: true } } },
  });
  if (!event || event.archivedAt) throw new EventMessageError(404, "Event not found");
  if (event.status !== "PUBLISHED" && event.status !== "PAUSED") {
    throw new EventMessageError(409, "You can message attendees only while the event is live.");
  }

  // A super admin's hold pauses the event; it must also stop messages going out under the platform's name.
  if (event.moderationHeldAt) throw new EventMessageError(409, "This event is on hold, so messages can't be sent right now.");

  const audience = await eventMessageAudience(event.id);
  if (audience.length === 0) throw new EventMessageError(409, "Nobody has a ticket or confirmed registration for this event yet.");

  // The event row is locked for the check and the insert, so two simultaneous sends cannot both pass the daily limit.
  const message = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM events WHERE id = ${event.id} FOR UPDATE`;
    const sentToday = await tx.eventOrganizerMessage.count({ where: { eventId: event.id, createdAt: { gt: new Date(now.getTime() - DAY_MS) } } });
    if (sentToday >= MESSAGE_DAILY_LIMIT) {
      throw new EventMessageError(429, `You can send ${MESSAGE_DAILY_LIMIT} messages per event in 24 hours. Try again later.`);
    }
    return tx.eventOrganizerMessage.create({
      data: { eventId: event.id, sentById: params.senderUserId, subject, body, recipientCount: audience.length },
    });
  });
  // Queue in small parallel batches; each recipient has its own idempotency key, so a retry never double-sends.
  // A recipient that still fails after the retries is counted and audited instead of silently dropped.
  const failedRecipients: string[] = [];
  for (let i = 0; i < audience.length; i += ENQUEUE_BATCH) {
    await Promise.all(audience.slice(i, i + ENQUEUE_BATCH).map(async (userId) => {
      for (let attempt = 1; attempt <= ENQUEUE_ATTEMPTS; attempt += 1) {
        try {
          await enqueueNotificationIntent({
            eventKey: `event_message:${message.id}`,
            idempotencyKey: `event_message:${message.id}:${userId}`,
            eventType: "EVENT_ORGANIZER_MESSAGE",
            entityType: "EventOrganizerMessage",
            entityId: message.id,
            payload: {
              userId,
              eventId: event.id,
              eventTitle: event.title,
              organizerName: event.organizer?.name ?? "The organizer",
              subject,
              message: body,
              actionUrl: `/event/${event.id}`,
            },
            actorUserId: params.senderUserId,
          });
          return;
        } catch (error) {
          if (attempt === ENQUEUE_ATTEMPTS) {
            failedRecipients.push(userId);
            console.error(JSON.stringify({ event: "event_message_enqueue_failed", messageId: message.id, errorName: error instanceof Error ? error.name : "unknown" }));
          }
        }
      }
    }));
  }
  await logAudit({
    actorUserId: params.senderUserId,
    action: "event.message_sent",
    entityType: "Event",
    entityId: event.id,
    metadata: { messageId: message.id, recipients: audience.length, failedToQueue: failedRecipients.length },
  });
  return { id: message.id, recipientCount: audience.length - failedRecipients.length, failedToQueue: failedRecipients.length };
}

export async function listEventMessages(eventId: string) {
  const rows = await prisma.eventOrganizerMessage.findMany({
    where: { eventId },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: { id: true, subject: true, body: true, recipientCount: true, createdAt: true },
  });
  return rows;
}
