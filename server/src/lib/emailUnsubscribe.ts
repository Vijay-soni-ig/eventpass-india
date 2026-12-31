import crypto from "node:crypto";
import { prisma } from "./prisma";
import { logAudit } from "./audit";

/**
 * One-click unsubscribe for optional emails.
 *
 * Only reminder-style mail carries an unsubscribe link. Ticket confirmations, refunds, payment,
 * security and moderation mail is transactional and never gets one. The link carries an HMAC-signed
 * token naming the user and the notification type, so no login is needed (mail clients post to it
 * directly) and nobody can unsubscribe someone else or switch off a different type.
 */
export const OPTIONAL_EMAIL_TYPES = new Set([
  "EVENT_CHECKOUT_REMINDER",
  "ORGANIZER_NUDGE_FIRST_EVENT",
  "ORGANIZER_NUDGE_PUBLISH",
  "ORGANIZER_PENDING_REMINDER",
  "ORGANIZER_DAILY_SUMMARY",
  "EXHIBITOR_JOINS_EVENT",
  "ORGANIZER_TICKET_SOLD",
  "ORGANIZER_TICKETS_LOW",
  "ORGANIZER_STALLS_LOW",
  "EVENT_ORGANIZER_MESSAGE",
  "EVENT_WAITLIST_SPOT",
  "EVENT_SALES_OPEN",
  "EVENT_REMINDER_DAY_BEFORE",
  "EVENT_REMINDER_MORNING",
  "EVENT_FEEDBACK_REQUEST",
  "EVENT_FEEDBACK_DIGEST",
  "EVENT_FEEDBACK_REPLY",
]);

export function isOptionalEmailType(eventType: string): boolean {
  return OPTIONAL_EMAIL_TYPES.has(eventType);
}

function secret(): string {
  const value = process.env.JWT_SECRET;
  if (!value) throw new Error("JWT_SECRET is required to sign unsubscribe links");
  return `unsubscribe:${value}`;
}

function sign(payload: string): string {
  return crypto.createHmac("sha256", secret()).update(payload).digest("base64url");
}

export function createUnsubscribeToken(userId: string, eventType: string): string {
  const payload = Buffer.from(JSON.stringify({ u: userId, t: eventType })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function readUnsubscribeToken(token: string): { userId: string; eventType: string } | null {
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const expected = sign(payload);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { u?: unknown; t?: unknown };
    if (typeof parsed.u !== "string" || typeof parsed.t !== "string" || !isOptionalEmailType(parsed.t)) return null;
    return { userId: parsed.u, eventType: parsed.t };
  } catch {
    return null;
  }
}

export function appBase(): string {
  return (process.env.APP_BASE_URL ?? "http://localhost:5173").replace(/\/$/, "");
}

export function apiBase(): string {
  return (process.env.PUBLIC_API_BASE_URL?.trim() || appBase()).replace(/\/$/, "");
}

/** Links for one optional email: the one-click endpoint (mail header) and the confirmation page (footer). */
export function unsubscribeLinks(userId: string, eventType: string): { oneClickUrl: string; pageUrl: string } | null {
  if (!isOptionalEmailType(eventType)) return null;
  const token = createUnsubscribeToken(userId, eventType);
  return {
    oneClickUrl: `${apiBase()}/api/public/email-unsubscribe?token=${encodeURIComponent(token)}`,
    pageUrl: `${appBase()}/unsubscribe?token=${encodeURIComponent(token)}`,
  };
}

/** Switches the EMAIL channel off for that user and type. Safe to repeat. */
export async function applyUnsubscribe(token: string): Promise<{ ok: true; eventType: string } | { ok: false }> {
  const info = readUnsubscribeToken(token);
  if (!info) return { ok: false };
  const user = await prisma.user.findUnique({ where: { id: info.userId }, select: { id: true } });
  if (!user) return { ok: false };
  await prisma.notificationChannelPreference.upsert({
    where: { user_id_event_type_channel: { user_id: info.userId, event_type: info.eventType, channel: "EMAIL" } },
    create: { user_id: info.userId, event_type: info.eventType, channel: "EMAIL", enabled: false },
    update: { enabled: false, updated_at: new Date() },
  });
  await logAudit({
    actorUserId: info.userId,
    action: "notification.email_unsubscribed",
    entityType: "NotificationChannelPreference",
    entityId: info.userId,
    metadata: { eventType: info.eventType },
  });
  return { ok: true, eventType: info.eventType };
}
