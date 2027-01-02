import { logAudit } from "./audit";
import { createHash, randomBytes } from "crypto";
import { prisma } from "./prisma";
import { sendEmail } from "./notificationProviders";

export const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000; // 1 hour
// Do not email a new link if one was issued this recently — stops the form
// from being used to flood a mailbox.
export const PASSWORD_RESET_MIN_INTERVAL_MS = 60 * 1000;

export function hashResetToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function appBaseUrl(): string {
  return (process.env.APP_BASE_URL ?? "http://localhost:5173").replace(/\/$/, "");
}

/**
 * Issues a reset link for the account with this email, if one exists.
 * Returns whether an email went out. Only the platform admin may be told: public callers must respond
 * identically whether or not the account exists so the endpoint cannot be used to enumerate users.
 */
export async function requestPasswordReset(email: string): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, suspended: true, guestSince: true },
  });
  if (!user || user.suspended) return false;

  const latest = await prisma.passwordResetToken.findFirst({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  if (latest && Date.now() - latest.createdAt.getTime() < PASSWORD_RESET_MIN_INTERVAL_MS) return false;

  const token = randomBytes(32).toString("hex");
  await prisma.$transaction([
    // Only the newest link works.
    prisma.passwordResetToken.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: new Date() },
    }),
    prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash: hashResetToken(token),
        expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MS),
      },
    }),
  ]);

  await logAudit({ actorUserId: user.id, action: "auth.password_reset_requested", entityType: "User", entityId: user.id });
  // Nobody has opened a guest account yet: its tickets were sold or given to this address at a counter.
  const guest = user.guestSince !== null;
  const actionUrl = `${appBaseUrl()}/reset-password?token=${token}${guest ? "&new=1" : ""}`;
  const result = await sendEmail({
    recipientUserId: user.id,
    attempts: 1,
    content: {
      title: guest ? "Open your tickets on ExhibitTix" : "Reset your ExhibitTix password",
      body: guest
        ? "Tickets were sold or given to you with this email address. Set a password to see them online. It expires in 1 hour and can be used once. " +
          "If you didn't ask for this, you can ignore this email. Your tickets still work."
        : "We received a request to reset your ExhibitTix password. This link expires in 1 hour and can be used once. " +
          "If you didn't ask for this, you can ignore this email. Your password won't change.",
      actionUrl,
    },
  });

  // Never surface a delivery failure to the caller (it would reveal the account exists).
  if (!result.success) console.error("Password reset email was not delivered:", result.error);
  // The mock email provider sends nothing, so print the link for local development.
  if (process.env.NODE_ENV !== "production" && process.env.NOTIFICATION_EMAIL_PROVIDER === "mock") {
    console.info(`[dev] Password reset link for ${email}: ${actionUrl}`);
  }
  return result.success;
}
