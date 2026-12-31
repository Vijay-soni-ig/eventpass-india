import { createHmac, randomInt, timingSafeEqual } from "crypto";
import { prisma } from "./prisma";
import { isUndeliverableEmail } from "./counterHolder";
import { sendEmailToAddress } from "./notificationProviders";

// Guest ticket checkout (UX review P1 #2, product decision 2026-12-02): a visitor proves they
// own an email address with a one-time code instead of creating a password first. Verifying
// the code signs them in to a visitor account (created on first use), after which the normal
// authenticated reservation, order, payment verification, capacity and idempotency rules
// apply unchanged. The code never authorizes anything on its own.

export const EMAIL_CODE_TTL_MS = 10 * 60 * 1000;
export const EMAIL_CODE_MAX_ATTEMPTS = 5;
/** Don't send another code to the same address within this window (mailbox flooding). */
export const EMAIL_CODE_MIN_INTERVAL_MS = 60 * 1000;
/** Hard cap of codes per address per hour, whatever the IP. */
export const EMAIL_CODE_MAX_PER_HOUR = 5;

function secret(): string {
  const value = process.env.JWT_SECRET;
  if (!value) throw new Error("JWT_SECRET is required to hash email codes");
  return value;
}

export function hashEmailCode(email: string, code: string): string {
  return createHmac("sha256", secret()).update(`${email}:${code}`).digest("hex");
}

export type RequestCodeResult = { sent: true } | { sent: false; reason: "throttled" };

/**
 * Issues a 6-digit code for this address. Responds the same way whether or not an account
 * exists, so the endpoint can't be used to discover accounts.
 */
export async function requestEmailLoginCode(email: string, purpose: "login" | "change_email" = "login"): Promise<RequestCodeResult> {
  // Nobody can read mail there, so whoever asks is guessing: these are the accounts that hold tickets sold without an address.
  // Answered like any other address, but no code exists.
  if (isUndeliverableEmail(email)) return { sent: true };
  const now = Date.now();
  const recent = await prisma.emailLoginCode.findMany({
    where: { email, createdAt: { gt: new Date(now - 60 * 60 * 1000) } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  if (recent[0] && now - recent[0].createdAt.getTime() < EMAIL_CODE_MIN_INTERVAL_MS) return { sent: false, reason: "throttled" };
  if (recent.length >= EMAIL_CODE_MAX_PER_HOUR) return { sent: false, reason: "throttled" };

  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await prisma.$transaction([
    // Only the newest code works.
    prisma.emailLoginCode.updateMany({ where: { email, usedAt: null }, data: { usedAt: new Date() } }),
    prisma.emailLoginCode.create({ data: { email, codeHash: hashEmailCode(email, code), expiresAt: new Date(now + EMAIL_CODE_TTL_MS) } }),
  ]);

  const result = await sendEmailToAddress({
    to: email,
    content: {
      title: `${code} is your ExhibitTix code`,
      code,
      body: purpose === "change_email"
        ? `Use ${code} to confirm this as the new email address for your ExhibitTix account. It expires in 10 minutes. If you didn't ask for this, you can ignore this email and nothing will change.`
        : `Use ${code} to confirm your email and finish getting your tickets. It expires in 10 minutes. If you didn't ask for this, you can ignore this email.`,
    },
  });
  if (!result.success) console.error("Email code was not delivered:", result.error);
  if (process.env.NODE_ENV !== "production" && process.env.NOTIFICATION_EMAIL_PROVIDER === "mock") {
    console.info(`[dev] Email code for ${email}: ${code}`);
  }
  return { sent: true };
}

export type VerifyCodeResult = { ok: true } | { ok: false; reason: "invalid" | "expired" | "locked" };

/** Checks and consumes the newest code for this address. Single-use, even under concurrent calls. */
export async function verifyEmailLoginCode(email: string, code: string): Promise<VerifyCodeResult> {
  if (isUndeliverableEmail(email)) return { ok: false, reason: "expired" };
  const record = await prisma.emailLoginCode.findFirst({
    where: { email, usedAt: null },
    orderBy: { createdAt: "desc" },
  });
  if (!record) return { ok: false, reason: "expired" };
  if (record.expiresAt.getTime() <= Date.now()) return { ok: false, reason: "expired" };
  if (record.attempts >= EMAIL_CODE_MAX_ATTEMPTS) return { ok: false, reason: "locked" };

  const expected = Buffer.from(record.codeHash, "hex");
  const actual = Buffer.from(hashEmailCode(email, code), "hex");
  const matches = expected.length === actual.length && timingSafeEqual(expected, actual);
  if (!matches) {
    await prisma.emailLoginCode.updateMany({ where: { id: record.id, usedAt: null }, data: { attempts: { increment: 1 } } });
    return { ok: false, reason: record.attempts + 1 >= EMAIL_CODE_MAX_ATTEMPTS ? "locked" : "invalid" };
  }

  // Atomic single use: only one request can flip usedAt, and only while still under the limits.
  const claimed = await prisma.emailLoginCode.updateMany({
    where: { id: record.id, usedAt: null, expiresAt: { gt: new Date() }, attempts: { lt: EMAIL_CODE_MAX_ATTEMPTS } },
    data: { usedAt: new Date() },
  });
  return claimed.count === 1 ? { ok: true } : { ok: false, reason: "expired" };
}
