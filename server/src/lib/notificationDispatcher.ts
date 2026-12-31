import { unsubscribeLinks } from "./emailUnsubscribe";
import { Prisma } from "@prisma/client";
import type { NotificationType } from "@prisma/client";
import { prisma } from "./prisma";
import { logAudit } from "./audit";
import { claimNotificationIntent, markNotificationIntentCompleted, markNotificationIntentRetryOrDead, type NotificationChannel } from "./notificationOutboxService";
import { claimNotificationDelivery, markNotificationDeliverySent, markNotificationDeliverySuppressed, scheduleNotificationDeliveryRetry, markNotificationDeliveryFailed } from "./notificationDeliveryService";
import { sendInApp, sendEmail, sendPush } from "./notificationProviders";
import { ticketPdfAttachments } from "./eventTicketConfirmation";
import { stallInvoicePdfForEmail } from "./stallInvoiceData";
import { eventForEmail } from "./emailLayout";
import { sendWhatsApp } from "./whatsappProvider";
import { getNotificationEvent } from "./notificationEventRegistry";
import { sentByDefault } from "./notificationChannelCatalog";
import { getNotificationTemplate, renderNotificationTemplate } from "./notificationTemplates";

export const MAX_INTENT_ATTEMPTS = 5;
export const MAX_DELIVERY_ATTEMPTS = 5;
const BASE_RETRY_DELAY_MS = 30_000;
const MAX_RETRY_DELAY_MS = 30 * 60_000;

type LegacyPreferenceField = "eventPublished" | "eventUpdated" | "eventDateChanged" | "ticketsAvailable" | "organizerProfileUpdated";
const LEGACY_PREFERENCE_FIELD: Partial<Record<string, LegacyPreferenceField>> = {
  EVENT_PUBLISHED: "eventPublished",
  EVENT_UPDATED: "eventUpdated",
  EVENT_DATE_CHANGED: "eventDateChanged",
  EVENT_TICKETS_AVAILABLE: "ticketsAvailable",
  ORGANIZER_PROFILE_UPDATED: "organizerProfileUpdated",
};

export function backoffDelayMs(attempts: number): number {
  return Math.min(BASE_RETRY_DELAY_MS * 2 ** Math.max(0, attempts - 1), MAX_RETRY_DELAY_MS);
}

export function renderContent(eventType: string, payload: Record<string, unknown>, entityId: string) {
  return renderNotificationTemplate({ eventType, payload, entityId });
}

/**
 * The `provider` column on notification_deliveries was defined in the
 * schema and read back by claimNotificationDelivery, but nothing ever wrote
 * it — every delivery row has provider = NULL forever, for every channel,
 * regardless of outcome. It is deterministic per channel (which adapter in
 * notificationProviders.ts handles a channel never varies at runtime), so
 * it is set once, at delivery-row creation, rather than left for
 * markNotificationDeliverySent to backfill only on success.
 */
const PROVIDER_BY_CHANNEL: Record<NotificationChannel, string> = {
  IN_APP: "in_app_native",
  EMAIL: "resend",
  PUSH: "web_push",
  WHATSAPP: "meta_whatsapp",
};

async function arePreferencesEnabled(userId: string, eventType: string, channel: NotificationChannel): Promise<boolean> {
  const channelRows = await prisma.$queryRaw<Array<{ enabled: boolean }>>(Prisma.sql`
    SELECT enabled FROM notification_channel_preferences
    WHERE user_id = ${userId} AND event_type = ${eventType} AND channel = ${channel}
    LIMIT 1
  `);
  if (channelRows.length > 0 ? !channelRows[0].enabled : !sentByDefault(eventType)) return false;

  const field = LEGACY_PREFERENCE_FIELD[eventType];
  if (!field) return true;

  // notification_preferences (the legacy Phase 22.1 table, unlike
  // notification_channel_preferences above) was never given snake_case
  // column names — every column, including the join key, is camelCase and
  // therefore must be double-quoted in raw SQL. An unquoted identifier is
  // folded to lowercase by Postgres and does not match, so both the column
  // being selected AND the "userId" WHERE clause needed quoting here — every
  // call previously threw "column ... does not exist" and permanently
  // failed every follower-notification delivery. Found by actually running
  // the dispatcher against a real database; no existing test had exercised
  // this query path end-to-end because the dispatcher ships disabled by
  // default (NOTIFICATION_DISPATCHER_ENABLED=false).
  const preferenceRows = await prisma.$queryRaw<Array<{ enabled: boolean }>>(Prisma.sql`
    SELECT "${Prisma.raw(field)}" AS enabled
    FROM notification_preferences
    WHERE "userId" = ${userId}
    LIMIT 1
  `);
  return preferenceRows.length === 0 ? true : preferenceRows[0].enabled;
}

export async function processOneIntent(workerId: string): Promise<"processed" | "empty"> {
  const intent = await claimNotificationIntent(workerId);
  if (!intent) return "empty";

  try {
    const event = getNotificationEvent(intent.eventType);
    const template = getNotificationTemplate(intent.eventType);
    if (!event || !template) {
      await deadLetterIntent(intent.id, workerId, `No notification definition/template registered for event type "${intent.eventType}"`, "no_handler");
      return "processed";
    }
    if (!intent.entityId) {
      await deadLetterIntent(intent.id, workerId, "Intent has no entityId to resolve a recipient from", "missing_entity_id");
      return "processed";
    }

    const payload = (intent.payload ?? {}) as Record<string, unknown>;
    const recipients = await event.resolveRecipients(payload, intent.entityId);
    if (recipients.length === 0) {
      await deadLetterIntent(intent.id, workerId, "No recipient could be resolved for this intent", "no_recipient");
      return "processed";
    }

    for (const recipient of recipients) {
      for (const channel of recipient.channels) {
        if (!template.channels.includes(channel)) continue;
        const enabled = await arePreferencesEnabled(recipient.userId, intent.eventType, channel);
        await prisma.$executeRaw(Prisma.sql`
          INSERT INTO notification_deliveries (intent_id, recipient_user_id, channel, provider, status, template_key, available_at)
          VALUES (${intent.id}, ${recipient.userId}, ${channel}, ${PROVIDER_BY_CHANNEL[channel]}, ${enabled ? "PENDING" : "SUPPRESSED"}, ${template.key}, NOW())
          ON CONFLICT (intent_id, recipient_user_id, channel) DO NOTHING
        `);
      }
    }

    await markNotificationIntentCompleted(intent.id, workerId);
    return "processed";
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown intent processing error";
    if (intent.attempts >= MAX_INTENT_ATTEMPTS) await deadLetterIntent(intent.id, workerId, message, "max_attempts_exceeded");
    else await markNotificationIntentRetryOrDead(intent.id, workerId, message, "retry", new Date(Date.now() + backoffDelayMs(intent.attempts)));
    return "processed";
  }
}

async function deadLetterIntent(intentId: string, workerId: string, message: string, reason: string): Promise<void> {
  await markNotificationIntentRetryOrDead(intentId, workerId, message, "dead_letter");
  await logAudit({ actorUserId: null, action: "notification.intent_dead_letter", entityType: "NotificationIntent", entityId: intentId, metadata: { reason, error: message } });
}

export async function processOneDelivery(workerId: string): Promise<"processed" | "empty"> {
  const delivery = await claimNotificationDelivery(workerId);
  if (!delivery) return "empty";

  try {
    const intentRows = await prisma.$queryRaw<Array<{ event_type: string; entity_type: string | null; entity_id: string | null; payload: unknown }>>(Prisma.sql`
      SELECT event_type, entity_type, entity_id, payload FROM notification_intents WHERE id = ${delivery.intentId} LIMIT 1
    `);
    const intent = intentRows[0];
    if (!intent) {
      await markNotificationDeliveryFailed(delivery.id, workerId, "Parent intent no longer exists");
      return "processed";
    }

    // Event-level and channel-level preferences are authoritative at send time.
    // This closes the window where a recipient changes either preference after
    // intent expansion but before a worker sends a pending or retrying delivery.
    if (!(await arePreferencesEnabled(delivery.recipientUserId, intent.event_type, delivery.channel as NotificationChannel))) {
      await markNotificationDeliverySuppressed(delivery.id, workerId, "Notification preference disabled by recipient");
      return "processed";
    }

    const payload = (intent.payload ?? {}) as Record<string, unknown>;
    const rendered = renderContent(intent.event_type, payload, intent.entity_id ?? delivery.intentId);
    if (!rendered) {
      await markNotificationDeliveryFailed(delivery.id, workerId, `No template registered for event type "${intent.event_type}"`);
      await logAudit({ actorUserId: null, action: "notification.delivery_failed", entityType: "NotificationDelivery", entityId: delivery.id, metadata: { reason: "no_template", eventType: intent.event_type } });
      return "processed";
    }
    const { content } = rendered;
    const forceFailUntilAttempt = typeof payload.__testForceFailUntilAttempt === "number" ? payload.__testForceFailUntilAttempt : undefined;

    let result: Awaited<ReturnType<typeof sendEmail>>;
    if (delivery.channel === "IN_APP") {
      result = await sendInApp({
        recipientUserId: delivery.recipientUserId,
        notificationType: intent.event_type as NotificationType,
        entityType: intent.entity_type ?? "Notification",
        entityId: intent.entity_id ?? delivery.intentId,
        sourceVersion: delivery.intentId,
        content,
        organizerId: typeof payload.organizerId === "string" ? payload.organizerId : null,
      });
    } else if (delivery.channel === "EMAIL") {
      const attachments = intent.event_type === "EVENT_TICKETS_CONFIRMED"
        ? await ticketPdfAttachments(payload, delivery.recipientUserId)
        : intent.event_type === "STALL_BOOKING_CONFIRMED" && intent.entity_id
        ? await stallInvoicePdfForEmail(payload, intent.entity_id)
        : undefined;
      result = await sendEmail({ recipientUserId: delivery.recipientUserId, content, attempts: delivery.attempts, forceFailUntilAttempt, attachments, unsubscribe: unsubscribeLinks(delivery.recipientUserId, String(intent.event_type)), eventType: String(intent.event_type), event: await eventForEmail(payload, intent.entity_type, intent.entity_id) });
    } else if (delivery.channel === "PUSH") {
      result = await sendPush({ recipientUserId: delivery.recipientUserId, content, attempts: delivery.attempts, forceFailUntilAttempt });
    } else {
      result = await sendWhatsApp({
        recipientUserId: delivery.recipientUserId,
        eventType: intent.event_type,
        payload,
        content,
        attempts: delivery.attempts,
        forceFailUntilAttempt,
      });
    }

    if (result.suppressed) {
      await markNotificationDeliverySuppressed(delivery.id, workerId, result.error ?? "Delivery suppressed by provider policy");
    } else if (result.success) {
      await markNotificationDeliverySent(delivery.id, workerId, result.providerMessageId);
    } else if (delivery.attempts >= MAX_DELIVERY_ATTEMPTS) {
      await markNotificationDeliveryFailed(delivery.id, workerId, result.error ?? "Unknown delivery failure");
      await logAudit({ actorUserId: null, action: "notification.delivery_failed", entityType: "NotificationDelivery", entityId: delivery.id, metadata: { channel: delivery.channel, error: result.error, attempts: delivery.attempts } });
    } else {
      await scheduleNotificationDeliveryRetry(delivery.id, workerId, result.error ?? "Unknown transient failure", new Date(Date.now() + backoffDelayMs(delivery.attempts)));
    }
    return "processed";
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown delivery processing error";
    if (delivery.attempts >= MAX_DELIVERY_ATTEMPTS) await markNotificationDeliveryFailed(delivery.id, workerId, message);
    else await scheduleNotificationDeliveryRetry(delivery.id, workerId, message, new Date(Date.now() + backoffDelayMs(delivery.attempts)));
    return "processed";
  }
}

export interface DispatchTickResult { intentsProcessed: number; deliveriesProcessed: number; }

export async function runDispatcherTick(workerId: string, maxPerTick = 20): Promise<DispatchTickResult> {
  let intentsProcessed = 0;
  for (let i = 0; i < maxPerTick; i++) {
    if ((await processOneIntent(workerId)) === "empty") break;
    intentsProcessed++;
  }
  let deliveriesProcessed = 0;
  for (let i = 0; i < maxPerTick; i++) {
    if ((await processOneDelivery(workerId)) === "empty") break;
    deliveriesProcessed++;
  }
  return { intentsProcessed, deliveriesProcessed };
}
