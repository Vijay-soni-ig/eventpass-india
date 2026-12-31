import { prisma } from "./prisma";
import type { NotificationType } from "@prisma/client";
import webpush from "web-push";
import { isUndeliverableEmail } from "./counterHolder";
import { actionLabel, emailSupportAddress, renderEmailHtml, renderEmailText, type EmailContent, type EmailEvent } from "./emailLayout";

export interface SendResult {
  success: boolean;
  providerMessageId?: string;
  error?: string;
  suppressed?: boolean;
}

export interface RenderedContent {
  title: string;
  body: string;
  actionUrl: string;
}

/** Notices carry a path inside the app. An email is read outside it, so there the link needs the site's address. */
export function absoluteLink(actionUrl: string): string {
  return actionUrl.startsWith("/") ? `${(process.env.APP_BASE_URL ?? "http://localhost:5173").replace(/\/$/, "")}${actionUrl}` : actionUrl;
}

function shouldSimulateFailure(attempts: number, forceFailUntilAttempt?: number): boolean {
  return typeof forceFailUntilAttempt === "number" && attempts <= forceFailUntilAttempt;
}


/**
 * IN_APP delivery writes into the existing `notifications` table (Phase 22/26
 * model) so it is picked up by the bell/list UI. No external provider is
 * required for this channel.
 *
 * Idempotent by construction: the table's existing
 * @@unique([userId, entityId, type, sourceVersion]) constraint is reused with
 * sourceVersion set to the INTENT id by the caller, so re-processing the same
 * intent cannot create a second in-app notification for the same delivery.
 */
export async function sendInApp(params: {
  recipientUserId: string;
  notificationType: NotificationType;
  entityType: string;
  entityId: string;
  sourceVersion: string;
  content: RenderedContent;
  organizerId?: string | null;
}): Promise<SendResult> {
  try {
    await prisma.notification.upsert({
      where: {
        userId_entityId_type_sourceVersion: {
          userId: params.recipientUserId,
          entityId: params.entityId,
          type: params.notificationType,
          sourceVersion: params.sourceVersion,
        },
      },
      create: {
        userId: params.recipientUserId,
        type: params.notificationType,
        title: params.content.title,
        message: params.content.body,
        entityType: params.entityType,
        entityId: params.entityId,
        actionUrl: params.content.actionUrl,
        organizerId: params.organizerId ?? null,
        sourceVersion: params.sourceVersion,
      },
      update: {},
    });
    return { success: true };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Unknown in-app delivery error" };
  }
}

/**
 * Mock/no-op EMAIL adapter. A real provider must be wired before production
 * email delivery is enabled. The mock adapter deliberately fails closed in
 * production so an unconfigured deployment cannot record a fake successful
 * email delivery.
 *
 * `forceFailUntilAttempt` exists only for deterministic non-production tests.
 */
export async function sendEmail(params: {
  recipientUserId: string;
  content: RenderedContent;
  attempts: number;
  forceFailUntilAttempt?: number;
  /** Optional file attachments (sent base64-encoded), for example a PDF ticket. */
  attachments?: Array<{ filename: string; content: Buffer }>;
  /** Present only for optional (reminder-style) mail: adds the unsubscribe header and footer link. */
  unsubscribe?: { oneClickUrl: string; pageUrl: string } | null;
  /** What the notice is about: names the button and adds the event under the message. */
  eventType?: string;
  event?: EmailEvent | null;
}): Promise<SendResult> {
  if (shouldSimulateFailure(params.attempts, params.forceFailUntilAttempt)) {
    return { success: false, error: "Simulated transient provider failure (test-only)" };
  }

  // Tickets sold at the counter without an email address: there is nobody to write to, and that is no failure.
  const recipient = await prisma.user.findUnique({ where: { id: params.recipientUserId }, select: { email: true } });
  if (recipient && isUndeliverableEmail(recipient.email)) return { success: false, suppressed: true, error: "This account has no email address" };

  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!apiKey || !from) {
    if (process.env.NOTIFICATION_EMAIL_PROVIDER === "mock" && process.env.NODE_ENV !== "production") {
      const user = await prisma.user.findUnique({
        where: { id: params.recipientUserId },
        select: { email: true },
      });
      if (!user?.email) return { success: false, error: "Recipient email address is unavailable" };
      return {
        success: true,
        providerMessageId: `mock-email-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      };
    }
    return { success: false, error: "Email provider is not configured" };
  }

  const user = await prisma.user.findUnique({
    where: { id: params.recipientUserId },
    select: { email: true },
  });
  if (!user?.email) return { success: false, error: "Recipient email address is unavailable" };

  if (process.env.NODE_ENV === "staging") {
    const allowedRecipients = (process.env.NOTIFICATION_EMAIL_ALLOWED_RECIPIENTS ?? "")
      .split(",")
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean);
    if (!allowedRecipients.includes(user.email.toLowerCase())) {
      return {
        success: false,
        suppressed: true,
        error: "Recipient is not included in the staging email allowlist",
      };
    }
  }

  const email: EmailContent = {
    title: params.content.title,
    body: params.content.body,
    action: { label: actionLabel(params.content.actionUrl, params.eventType), url: absoluteLink(params.content.actionUrl) },
    event: params.event,
    unsubscribeUrl: params.unsubscribe?.pageUrl,
    supportEmail: await emailSupportAddress(),
  };
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: [user.email],
        subject: params.content.title,
        html: renderEmailHtml(email),
        text: renderEmailText(email),
        ...(params.unsubscribe
          ? {
              headers: {
                "List-Unsubscribe": `<${params.unsubscribe.oneClickUrl}>`,
                "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
              },
            }
          : {}),
        ...(params.attachments?.length
          ? { attachments: params.attachments.map((file) => ({ filename: file.filename, content: file.content.toString("base64") })) }
          : {}),
      }),
    });
    const body = (await response.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!response.ok) return { success: false, error: body.message ?? "Email provider rejected the notification" };
    return { success: true, providerMessageId: body.id };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Email delivery failed" };
  }
}

/**
 * Sends a transactional email to an address that may not belong to an account yet
 * (for example a guest checkout code). Same provider, mock and staging-allowlist rules as sendEmail.
 */
export async function sendEmailToAddress(params: {
  to: string;
  content: { title: string; body: string; actionUrl?: string; /** A one-time code to show large. */ code?: string; events?: EmailContent["events"]; reason?: string };
  /** For a mailing people signed up to: adds the unsubscribe header and footer link. */
  unsubscribe?: { oneClickUrl: string; pageUrl: string };
  /** Optional file attachments (sent base64-encoded). */
  attachments?: Array<{ filename: string; content: Buffer }>;
}): Promise<SendResult> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!apiKey || !from) {
    if (process.env.NOTIFICATION_EMAIL_PROVIDER === "mock" && process.env.NODE_ENV !== "production") {
      return { success: true, providerMessageId: `mock-email-${Date.now()}-${Math.random().toString(36).slice(2, 10)}` };
    }
    return { success: false, error: "Email provider is not configured" };
  }
  if (process.env.NODE_ENV === "staging") {
    const allowedRecipients = (process.env.NOTIFICATION_EMAIL_ALLOWED_RECIPIENTS ?? "")
      .split(",")
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean);
    if (!allowedRecipients.includes(params.to.toLowerCase())) {
      return { success: false, suppressed: true, error: "Recipient is not included in the staging email allowlist" };
    }
  }
  const { title, body: message, actionUrl, code } = params.content;
  const email: EmailContent = {
    title,
    body: message,
    code,
    action: actionUrl ? { label: actionLabel(actionUrl), url: absoluteLink(actionUrl) } : undefined,
    events: params.content.events,
    reason: params.content.reason ?? "You get this email because this address was used on ExhibitTix.",
    unsubscribeUrl: params.unsubscribe?.pageUrl,
    supportEmail: await emailSupportAddress(),
  };
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: [params.to],
        subject: params.content.title,
        html: renderEmailHtml(email),
        text: renderEmailText(email),
        ...(params.unsubscribe
          ? { headers: { "List-Unsubscribe": `<${params.unsubscribe.oneClickUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } }
          : {}),
        ...(params.attachments?.length
          ? { attachments: params.attachments.map((file) => ({ filename: file.filename, content: file.content.toString("base64") })) }
          : {}),
      }),
    });
    const body = (await response.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!response.ok) return { success: false, error: body.message ?? "Email provider rejected the message" };
    return { success: true, providerMessageId: body.id };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Email delivery failed" };
  }
}

/**
 * Production Web Push delivery using browser subscriptions and VAPID.
 * Expired subscriptions are revoked automatically; transient provider failures
 * are returned to the dispatcher so its existing retry/dead-letter machinery applies.
 */
export async function sendPush(params: {
  recipientUserId: string;
  content: RenderedContent;
  attempts: number;
  forceFailUntilAttempt?: number;
}): Promise<SendResult> {
  if (shouldSimulateFailure(params.attempts, params.forceFailUntilAttempt)) {
    return { success: false, error: "Simulated transient provider failure (test-only)" };
  }

  const subject = process.env.VAPID_SUBJECT?.trim();
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!subject || !publicKey || !privateKey) {
    return { success: false, error: "Push provider is not configured" };
  }

  const subscriptions = await prisma.notificationPushSubscription.findMany({
    where: { userId: params.recipientUserId, revokedAt: null },
    select: { id: true, endpoint: true, p256dh: true, auth: true },
  });

  if (subscriptions.length === 0) {
    return { success: true, providerMessageId: "web-push-no-active-subscription" };
  }

  webpush.setVapidDetails(subject, publicKey, privateKey);

  const payload = JSON.stringify({
    title: params.content.title,
    body: params.content.body,
    url: params.content.actionUrl,
  });

  const results = await Promise.all(subscriptions.map(async (subscription) => {
    try {
      const response = await webpush.sendNotification(
        {
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth },
        },
        payload,
        { TTL: 86400, urgency: "normal", contentEncoding: "aes128gcm" },
      );
      await prisma.notificationPushSubscription.updateMany({
        where: { id: subscription.id, revokedAt: null },
        data: { lastUsedAt: new Date() },
      });
      return { success: true, id: response.headers?.location ?? subscription.id };
    } catch (error) {
      const statusCode = typeof error === "object" && error !== null && "statusCode" in error
        ? Number((error as { statusCode?: number }).statusCode)
        : undefined;

      if (statusCode === 404 || statusCode === 410) {
        await prisma.notificationPushSubscription.updateMany({
          where: { id: subscription.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        return { success: false, gone: true, error: "Push subscription expired or was rejected by the push service" };
      }

      return {
        success: false,
        gone: false,
        error: error instanceof Error ? error.message : "Push delivery failed",
      };
    }
  }));

  const delivered = results.filter((result) => result.success);
  const activeFailures = results.filter((result) => !result.success && !result.gone);
  if (delivered.length > 0) {
    return {
      success: true,
      providerMessageId: delivered.map((result) => result.id).join(",").slice(0, 500),
    };
  }
  if (activeFailures.length === 0) {
    return { success: true, providerMessageId: "web-push-no-active-subscription" };
  }
  return { success: false, error: activeFailures.map((result) => result.error).join("; ").slice(0, 1000) };
}


export async function sendTeamInvitationEmail(params: {
  recipientEmail: string;
  organizationName: string;
  role: string;
  invitationUrl: string;
}): Promise<SendResult> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!apiKey || !from) {
    if (process.env.NODE_ENV === "production") {
      return { success: false, error: "Email provider is not configured" };
    }
    console.log(JSON.stringify({
      event: "team_invitation_mock_email",
      to: params.recipientEmail,
      organizationName: params.organizationName,
      role: params.role,
      invitationUrl: params.invitationUrl,
    }));
    return { success: true, providerMessageId: `mock-team-invite-${Date.now()}` };
  }

  const email: EmailContent = {
    title: `You're invited to join ${params.organizationName}`,
    body: `${params.organizationName} invited you to their team on ExhibitTix. Your role: ${params.role}.\n\nThe invitation is for this email address and expires in 7 days. If you don't know them, you can ignore this email.`,
    action: { label: "Accept the invitation", url: params.invitationUrl },
    reason: `You get this email because ${params.organizationName} invited this address.`,
    supportEmail: await emailSupportAddress(),
  };
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: [params.recipientEmail],
        subject: `You're invited to join ${params.organizationName} on ExhibitTix`,
        html: renderEmailHtml(email),
        text: renderEmailText(email),
      }),
    });
    const body = (await response.json().catch(() => ({}))) as { message?: string; id?: string };
    if (!response.ok) return { success: false, error: body?.message ?? "Email provider rejected the invitation" };
    return { success: true, providerMessageId: body?.id };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Email delivery failed" };
  }
}
