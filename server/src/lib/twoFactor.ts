import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "crypto";
import type { User } from "@prisma/client";
import { prisma } from "./prisma";
import { base32Encode, matchTotpStep, otpauthUrl } from "./totp";

/**
 * Second factor for super admins: an authenticator-app code (TOTP) or a one-time recovery code, asked
 * for after the password is right. The secret is encrypted at rest (AES-256-GCM, key derived from
 * TWO_FACTOR_ENCRYPTION_KEY, falling back to JWT_SECRET). A code works once, wrong codes are counted,
 * and five misses lock the second step for 15 minutes.
 */
export const MAX_FAILED_CODES = 5;
export const LOCK_MS = 15 * 60 * 1000;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const RECOVERY_CODE_COUNT = 8;

function masterSecret(): string {
  const value = process.env.TWO_FACTOR_ENCRYPTION_KEY || process.env.JWT_SECRET;
  if (!value) throw new Error("JWT_SECRET (or TWO_FACTOR_ENCRYPTION_KEY) is required for two-factor sign-in");
  return value;
}
const key = () => createHash("sha256").update(`2fa-secret:${masterSecret()}`).digest();

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map((part) => part.toString("base64")).join(".");
}

export function decryptSecret(stored: string): string {
  const [iv, tag, body] = stored.split(".").map((part) => Buffer.from(part, "base64"));
  const decipher = createDecipheriv("aes-256-gcm", key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
}

const hashRecovery = (code: string) => createHmac("sha256", masterSecret()).update(`recovery:${code.toLowerCase().replace(/[^a-z0-9]/g, "")}`).digest("hex");

export function newSecret(): string {
  return base32Encode(randomBytes(20));
}

/** Starts (or restarts) enrolment: stores an encrypted, not-yet-active secret. */
export async function beginEnrolment(user: User) {
  const secret = newSecret();
  await prisma.user.update({ where: { id: user.id }, data: { twoFactorSecretEnc: encryptSecret(secret) } });
  return { secret, otpauthUrl: otpauthUrl(secret, user.email) };
}

function makeRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const raw = randomBytes(8).toString("hex").slice(0, 10);
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
}

export async function replaceRecoveryCodes(userId: string): Promise<string[]> {
  const codes = makeRecoveryCodes();
  await prisma.$transaction([
    prisma.userRecoveryCode.deleteMany({ where: { userId } }),
    prisma.userRecoveryCode.createMany({ data: codes.map((code) => ({ userId, codeHash: hashRecovery(code) })) }),
  ]);
  return codes;
}

export type SecondFactorResult = { ok: true; usedRecovery: boolean } | { ok: false; reason: "locked" | "invalid" };

/**
 * Checks a code against an active (or being-enrolled) secret. Used for sign-in, disabling, and the
 * confirming code during enrolment (`enrolling` skips the enabled check).
 */
export async function checkSecondFactor(user: User, rawCode: string, opts: { enrolling?: boolean } = {}): Promise<SecondFactorResult> {
  if (user.twoFactorLockedUntil && user.twoFactorLockedUntil.getTime() > Date.now()) return { ok: false, reason: "locked" };
  if (!user.twoFactorSecretEnc || (!opts.enrolling && !user.twoFactorEnabledAt)) return { ok: false, reason: "invalid" };
  const code = rawCode.trim();

  if (/^\d{6}$/.test(code)) {
    const step = matchTotpStep(decryptSecret(user.twoFactorSecretEnc), code);
    if (step !== null) {
      // Claim the step: a second request with the same code (or an older one) finds nothing to update.
      const claimed = await prisma.user.updateMany({
        where: { id: user.id, OR: [{ twoFactorLastStep: null }, { twoFactorLastStep: { lt: step } }] },
        data: { twoFactorLastStep: step, twoFactorFailedCount: 0, twoFactorLockedUntil: null },
      });
      if (claimed.count === 1) return { ok: true, usedRecovery: false };
    }
  } else if (!opts.enrolling) {
    const hash = hashRecovery(code);
    const rows = await prisma.userRecoveryCode.findMany({ where: { userId: user.id, usedAt: null }, select: { id: true, codeHash: true } });
    const match = rows.find((row) => timingSafeEqual(Buffer.from(row.codeHash), Buffer.from(hash)));
    if (match) {
      const used = await prisma.userRecoveryCode.updateMany({ where: { id: match.id, usedAt: null }, data: { usedAt: new Date() } });
      if (used.count === 1) {
        await prisma.user.update({ where: { id: user.id }, data: { twoFactorFailedCount: 0, twoFactorLockedUntil: null } });
        return { ok: true, usedRecovery: true };
      }
    }
  }

  const updated = await prisma.user.update({ where: { id: user.id }, data: { twoFactorFailedCount: { increment: 1 } }, select: { twoFactorFailedCount: true } });
  if (updated.twoFactorFailedCount >= MAX_FAILED_CODES) {
    await prisma.user.update({ where: { id: user.id }, data: { twoFactorLockedUntil: new Date(Date.now() + LOCK_MS), twoFactorFailedCount: 0 } });
    return { ok: false, reason: "locked" };
  }
  return { ok: false, reason: "invalid" };
}

/** A short-lived proof that the password step passed, exchanged with a code for a real session. */
export function signChallenge(userId: string, now = Date.now()): string {
  const body = `${userId}.${now + CHALLENGE_TTL_MS}`;
  const sig = createHmac("sha256", masterSecret()).update(`2fa-challenge:${body}`).digest("hex");
  return `${Buffer.from(body).toString("base64url")}.${sig}`;
}

export function readChallenge(token: string, now = Date.now()): string | null {
  const [encoded, sig] = token.split(".");
  if (!encoded || !sig) return null;
  const body = Buffer.from(encoded, "base64url").toString("utf8");
  const expected = createHmac("sha256", masterSecret()).update(`2fa-challenge:${body}`).digest("hex");
  if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  const [userId, expires] = body.split(".");
  if (!userId || !Number(expires) || Number(expires) < now) return null;
  return userId;
}

/** Whether platform admin routes should refuse admins who have not enrolled (opt-in for launch). */
export const adminTwoFactorRequired = () => process.env.REQUIRE_ADMIN_2FA === "true";
