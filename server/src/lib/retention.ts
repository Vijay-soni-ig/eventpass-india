import { prisma } from "./prisma";
import { pruneExpiredAuthSessions } from "./authSession";

const DAY_MS = 24 * 60 * 60 * 1000;

/** How long short-lived personal data is kept. Anything longer needs a reason (legal or product). */
export const RETENTION = {
  /** One-time login codes carry an email address; useless after they expire. */
  emailLoginCodeDays: 7,
  /** Read in-app notifications mention people and events; keep a year of history. */
  readNotificationDays: 365,
} as const;

export interface RetentionResult {
  emailLoginCodes: number;
  readNotifications: number;
}

/**
 * Deletes data past its retention period (DPDP storage limitation). Does not touch
 * payments, orders, invoices or audit logs: those are kept for legal and accounting reasons.
 */
export async function runRetention(now = new Date()): Promise<RetentionResult> {
  const codes = await prisma.emailLoginCode.deleteMany({
    where: { expiresAt: { lt: new Date(now.getTime() - RETENTION.emailLoginCodeDays * DAY_MS) } },
  });
  const notifications = await prisma.notification.deleteMany({
    where: { readAt: { not: null, lt: new Date(now.getTime() - RETENTION.readNotificationDays * DAY_MS) } },
  });
  await pruneExpiredAuthSessions();
  return { emailLoginCodes: codes.count, readNotifications: notifications.count };
}
