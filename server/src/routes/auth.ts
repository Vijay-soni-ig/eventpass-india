import { recordTermsConsent } from "../lib/consent";
import { hiddenTicketCount } from "../lib/unprovenEmail";
import { Request, RequestHandler, Response, Router } from "express";
import bcrypt from "bcrypt";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { prisma } from "../lib/prisma";
import { signToken, verifyToken } from "../lib/jwt";
import { createAuthSession, pruneExpiredAuthSessions, revokeAllUserSessions, revokeAuthSession } from "../lib/authSession";
import { serializeUser } from "../lib/serialize";
import { requireAuth } from "../middleware/auth";
import { getRoleContext } from "../lib/access";
import { resolveOrganizerId } from "../lib/organizer";
import { getOnboardingSummary } from "../lib/onboarding";
import { authSessionMutationRateLimit, passwordChangeRateLimit } from "../middleware/rateLimit";
import { resolveAddressAttemptLimit, resolveAuthAttemptLimit, resolveSignInCeiling } from "../lib/authRateLimitConfig";
import { isOrganizerRegistrationAllowed } from "../lib/platformPolicy";
import { compareLoginPassword } from "../lib/authCredentials";
import QRCode from "qrcode";
import { adminTwoFactorRequired, beginEnrolment, checkSecondFactor, readChallenge, replaceRecoveryCodes, signChallenge } from "../lib/twoFactor";
import { hashResetToken, requestPasswordReset } from "../lib/passwordReset";
import { isUndeliverableEmail } from "../lib/counterHolder";
import { sendEmailToAddress } from "../lib/notificationProviders";
import { requestEmailLoginCode, verifyEmailLoginCode } from "../lib/emailLoginCode";
import { logAudit } from "../lib/audit";
import { randomBytes } from "crypto";
import { getGoogleClientId, GoogleTokenError, verifyGoogleIdToken } from "../lib/googleIdToken";

function requestIp(req: Request): string {
  return req.ip ?? "";
}

function authRateLimitKey(req: Request): string {
  if (process.env.NODE_ENV === "test") {
    const testKey = req.get("X-Test-Rate-Limit-Key");
    if (testKey) return testKey;
  }
  return ipKeyGenerator(requestIp(req));
}

async function withRoles(user: Parameters<typeof serializeUser>[0]) {
  const roles = await getRoleContext(user);
  const onboarding = await getOnboardingSummary(user, roles);
  return { ...serializeUser(user), roles, onboarding };
}

/**
 * Someone who has just proved they own this email (a code sent to it, or Google vouching for it) is signing in
 * to an account whose email was never confirmed. Whoever created that account may not own the address - they
 * could have signed up with a stranger's email and a password they know. So the password becomes unusable
 * (the real owner sets one with "Forgot password") and every earlier session ends.
 */
async function claimUnverifiedAccount<T extends { id: string; emailVerifiedAt: Date | null }>(user: T): Promise<Date | null> {
  if (user.emailVerifiedAt) return user.emailVerifiedAt;
  const verifiedAt = new Date();
  const passwordHash = await bcrypt.hash(randomBytes(32).toString("hex"), 12);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: user.id }, data: { passwordHash, emailVerifiedAt: verifiedAt, guestSince: null } });
    await revokeAllUserSessions(user.id, tx);
  });
  return verifiedAt;
}

/** The first time someone opens the account that a counter made for their address. They have just accepted the terms. */
async function openGuestAccount(userId: string) {
  const user = await prisma.user.update({ where: { id: userId }, data: { termsAcceptedAt: new Date() } });
  await recordTermsConsent(userId, "guest_account_opened");
  return user;
}

async function issueSession(userId: string): Promise<string> {
  const token = signToken({ userId });
  const payload = verifyToken(token);
  await createAuthSession(userId, token, payload.jti);
  void pruneExpiredAuthSessions().catch(() => undefined);
  return token;
}

const router = Router();

const GOOGLE_NO_ACCOUNT = {
  error: "There's no ExhibitTix account for this Google account yet. Create one on the Sign Up tab.",
  code: "GOOGLE_NO_ACCOUNT",
};
const TOO_MANY_ATTEMPTS = { error: "Too many attempts. Please try again later." };

/**
 * Everything that could be a guess at a password or a code. Only attempts that prove nobody's identity use up the limit:
 * everyone on a venue's Wi-Fi shares one address, and visitors who sign in correctly must not lock out the next one.
 * An attempt counts from the moment it arrives until its handler calls identityProven(), so guesses sent all at once
 * cannot slip past. Requests refused here are not counted again. A right password that still needs the second factor
 * stays counted: nobody is signed in yet.
 *
 * Counted twice: for the account that is tried, and, with more room, for everything from this address.
 */
const failedAttempts = {
  windowMs: 15 * 60 * 1000,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  requestWasSuccessful: (_req: Request, res: Response) => res.locals.identityProven === true || res.locals.authAttemptRefused === true,
  handler: (_req: Request, res: Response) => {
    res.locals.authAttemptRefused = true;
    res.status(429).json(TOO_MANY_ATTEMPTS);
  },
} as const;
// The headers a client reads are the ones of the stricter limit, which comes second.
const attemptsFromAddress = rateLimit({ ...failedAttempts, limit: resolveAddressAttemptLimit(), standardHeaders: false, keyGenerator: authRateLimitKey });
const attemptsOnAccount = rateLimit({ ...failedAttempts, limit: resolveAuthAttemptLimit(), standardHeaders: true, keyGenerator: (req) => `${authRateLimitKey(req)}|${attemptedAccount(req)}` });
const authRateLimit: RequestHandler = (req, res, next) => {
  void attemptsFromAddress(req, res, (error?: unknown) => (error ? next(error) : void attemptsOnAccount(req, res, next)));
};

/** The routes that look the account up by the email in the request. */
const NAMES_ACCOUNT = new Set(["/login", "/email-code/verify"]);

/**
 * Whose account an attempt is about: the one that is signed in, or the one the request names. The others (a second factor, a reset link) share one budget per route for their
 * address: an email in such a request is not looked at, so a new one each time must not open a new budget.
 */
function attemptedAccount(req: Request): string {
  if (req.user) return req.user.id;
  // Express takes "/Login" and "/login/" for the same route, so they share one budget.
  const route = req.path.toLowerCase().replace(/\/+$/, "");
  const email: unknown = NAMES_ACCOUNT.has(route) ? req.body?.email : undefined;
  return typeof email === "string" ? email.trim().toLowerCase().slice(0, 254) : route;
}

/** The caller has just shown who they are, so this was not a failed attempt. Never call it before the check has passed. */
function identityProven(res: Response) {
  res.locals.identityProven = true;
}

/** Correct sign-ins cost work too (a password check, a new session), so one address still has a ceiling for all of them. */
const signInCeiling = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: resolveSignInCeiling(),
  // The headers a client reads are the ones of the stricter limit after this one.
  standardHeaders: false,
  legacyHeaders: false,
  keyGenerator: authRateLimitKey,
  message: TOO_MANY_ATTEMPTS,
});

/**
 * New accounts and emails we send. Success is what gets abused here, so every request counts. It has its own budget:
 * people creating accounts must not lock out people signing in. Someone who is signed in only asks for mail to their own
 * address and has a budget of their own, so a whole venue can confirm its addresses.
 */
const accountRequestRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: resolveAuthAttemptLimit(),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.user ? `user:${req.user.id}` : authRateLimitKey(req)),
  message: TOO_MANY_ATTEMPTS,
});

const passwordSchema = z
  .string()
  .min(12, "Password must be at least 12 characters")
  .max(128, "Password must be at most 128 characters")
  .regex(/[a-z]/, "Password must contain a lowercase letter")
  .regex(/[A-Z]/, "Password must contain an uppercase letter")
  .regex(/[0-9]/, "Password must contain a number")
  .regex(/[^A-Za-z0-9]/, "Password must contain a special character");

const signupPhoneSchema = z
  .string()
  .trim()
  .max(32)
  .regex(/^[0-9+()\-\s]*$/, "Phone number contains invalid characters");

const TERMS_REQUIRED_MESSAGE = "You must accept the Terms of Service and Privacy Policy to create an account";

/**
 * Creates what a new exhibitor or organizer account needs right after the user row exists.
 * Returns false when organizer provisioning failed and the user row was removed again.
 */
async function provisionWorkspace(userId: string, userType: "visitor" | "exhibitor" | "organizer", companyName?: string): Promise<boolean> {
  if (userType === "exhibitor" && companyName) {
    try {
      await prisma.exhibitorBusiness.create({
        data: {
          ownerId: userId,
          companyName,
          memberships: { create: { userId, role: "owner", status: "active" } },
        },
      });
    } catch (error) {
      // The business is created lazily on first use anyway; a failure here
      // must not strand a freshly created account.
      console.error("Exhibitor business provisioning at signup failed:", error);
    }
  }

  if (userType === "organizer") {
    try {
      await resolveOrganizerId(userId);
    } catch (error) {
      // Organizer provisioning is part of signup. If a required deployment
      // dependency (for example the Starter plan seed) is missing, do not
      // leave a half-created user that can never retry with the same email.
      // resolveOrganizerId() rolls back its own organizer transaction; this
      // cleanup removes the user created by the caller.
      try {
        await prisma.user.delete({ where: { id: userId } });
      } catch {
        // Preserve the original provisioning failure for logging/response.
      }
      console.error("Organizer signup provisioning failed:", error);
      return false;
    }
  }
  return true;
}

const signupSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: passwordSchema,
  fullName: z.string().trim().min(1).max(200),
  userType: z.enum(["visitor", "exhibitor", "organizer"]),
  phone: signupPhoneSchema.optional(),
  // Business name given at exhibitor signup; seeds the exhibitor profile.
  companyName: z.string().trim().min(2, "Business name must be at least 2 characters").max(160).optional(),
  // Consent is enforced here, not just in the UI: a direct API call without it is refused.
  // The acceptance time is stored as consent evidence.
  acceptedTerms: z
    .boolean({ error: TERMS_REQUIRED_MESSAGE })
    .refine((accepted) => accepted === true, { message: TERMS_REQUIRED_MESSAGE }),
});

router.post("/signup", accountRequestRateLimit, async (req, res) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message });
  }
  const { email, password, fullName, userType, phone, companyName } = parsed.data;

  if (userType === "organizer" && !(await isOrganizerRegistrationAllowed())) {
    return res.status(403).json({ error: "New organizer registrations are temporarily disabled." });
  }

  // ".invalid" addresses can't exist; ours stand for buyers without an email address and nobody may take one over.
  if (isUndeliverableEmail(email)) return res.status(400).json({ error: "Enter an email address that can receive mail." });

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing?.guestSince) {
    // Tickets sold or given at a counter wait for this address. Only its owner may open them, so the way in is by email.
    await requestPasswordReset(email);
    return res.status(409).json({ code: "GUEST_ACCOUNT", error: "Tickets are already waiting for this email address. We've emailed you a link: set a password with it, then sign in to see them." });
  }
  if (existing) {
    return res.status(409).json({ error: "An account with this email already exists" });
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const user = await prisma.user.create({
    data: {
      email,
      passwordHash,
      fullName,
      userType,
      phone: phone || null,
      termsAcceptedAt: new Date(),
    },
  });
  await recordTermsConsent(user.id, "signup");

  if (!(await provisionWorkspace(user.id, userType, companyName))) {
    return res.status(503).json({
      error: "Organizer signup is temporarily unavailable. Please try again later.",
    });
  }

  const token = await issueSession(user.id);
  await logAudit({ actorUserId: user.id, action: "auth.signup", entityType: "User", entityId: user.id, metadata: { userType, ip: requestIp(req) } });
  res.status(201).json({ token, user: await withRoles(user) });
});

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(128),
});

router.post("/login", signInCeiling, authRateLimit, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid email or password" });
  }
  const { email, password } = parsed.data;

  const user = await prisma.user.findUnique({ where: { email } });
  const valid = await compareLoginPassword(password, user?.passwordHash);
  if (!user || !valid) {
    // The attempted email is not stored: for an unknown address it would be arbitrary user input.
    await logAudit({ actorUserId: user?.id ?? null, action: "auth.login_failed", entityType: "User", entityId: user?.id, metadata: { ip: requestIp(req) } });
    return res.status(401).json({ error: "Invalid email or password" });
  }

  if (user.suspended) {
    await logAudit({ actorUserId: user.id, action: "auth.login_blocked_suspended", entityType: "User", entityId: user.id, metadata: { ip: requestIp(req) } });
    return res.status(403).json({ error: "This account has been suspended" });
  }

  // A second factor is set up: the password alone opens nothing. Hand back a short-lived challenge instead of a session.
  if (user.twoFactorEnabledAt) {
    await logAudit({ actorUserId: user.id, action: "auth.login_second_factor_required", entityType: "User", entityId: user.id, metadata: { ip: requestIp(req) } });
    return res.json({ twoFactorRequired: true, challengeToken: signChallenge(user.id) });
  }

  identityProven(res);
  const token = await issueSession(user.id);
  await logAudit({ actorUserId: user.id, action: "auth.login", entityType: "User", entityId: user.id, metadata: { method: "password", ip: requestIp(req) } });
  res.json({ token, user: await withRoles(user) });
});

// -------- Second factor (super admins) --------

const secondFactorLoginSchema = z.object({ challengeToken: z.string().min(20).max(400), code: z.string().trim().min(6).max(20) });

function secondFactorError(res: Response, reason: "locked" | "invalid") {
  return reason === "locked"
    ? res.status(429).json({ error: "Too many wrong codes. Wait 15 minutes and try again.", code: "TWO_FACTOR_LOCKED" })
    : res.status(401).json({ error: "That code isn't right. Check your authenticator app and try again.", code: "TWO_FACTOR_INVALID" });
}

router.post("/login/2fa", signInCeiling, authRateLimit, async (req, res) => {
  const parsed = secondFactorLoginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Enter the code from your authenticator app" });
  const userId = readChallenge(parsed.data.challengeToken);
  if (!userId) return res.status(401).json({ error: "Your sign-in timed out. Enter your password again.", code: "TWO_FACTOR_CHALLENGE_EXPIRED" });
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || !user.twoFactorEnabledAt) return res.status(401).json({ error: "Your sign-in timed out. Enter your password again.", code: "TWO_FACTOR_CHALLENGE_EXPIRED" });
  if (user.suspended) return res.status(403).json({ error: "This account has been suspended" });

  const result = await checkSecondFactor(user, parsed.data.code);
  if (!result.ok) {
    await logAudit({ actorUserId: user.id, action: "auth.second_factor_failed", entityType: "User", entityId: user.id, metadata: { reason: result.reason, ip: requestIp(req) } });
    return secondFactorError(res, result.reason);
  }
  identityProven(res);
  const token = await issueSession(user.id);
  await logAudit({ actorUserId: user.id, action: "auth.login", entityType: "User", entityId: user.id, metadata: { method: result.usedRecovery ? "password+recovery_code" : "password+totp", ip: requestIp(req) } });
  res.json({ token, user: await withRoles(user), usedRecoveryCode: result.usedRecovery });
});

function requireAdminForTwoFactor(req: import("express").Request, res: Response, next: import("express").NextFunction) {
  if (!req.user?.platformRole) return res.status(403).json({ error: "Two-factor sign-in is for platform administrators." });
  next();
}

router.post("/2fa/setup", requireAuth, requireAdminForTwoFactor, authSessionMutationRateLimit, async (req, res) => {
  if (req.user!.twoFactorEnabledAt) return res.status(409).json({ error: "Two-factor sign-in is already on. Turn it off first to set it up again." });
  const { secret, otpauthUrl } = await beginEnrolment(req.user!);
  res.json({ secret, otpauthUrl, qrDataUrl: await QRCode.toDataURL(otpauthUrl, { margin: 1, width: 220 }) });
});

const codeOnlySchema = z.object({ code: z.string().trim().min(6).max(20) });

router.post("/2fa/enable", requireAuth, requireAdminForTwoFactor, authSessionMutationRateLimit, async (req, res) => {
  const parsed = codeOnlySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Enter the 6-digit code from your authenticator app" });
  const user = req.user!;
  if (user.twoFactorEnabledAt) return res.status(409).json({ error: "Two-factor sign-in is already on." });
  if (!user.twoFactorSecretEnc) return res.status(409).json({ error: "Start the setup first." });
  const result = await checkSecondFactor(user, parsed.data.code, { enrolling: true });
  if (!result.ok) return secondFactorError(res, result.reason);
  await prisma.user.update({ where: { id: user.id }, data: { twoFactorEnabledAt: new Date() } });
  const recoveryCodes = await replaceRecoveryCodes(user.id);
  await logAudit({ actorUserId: user.id, action: "auth.two_factor_enabled", entityType: "User", entityId: user.id, metadata: { ip: requestIp(req) } });
  res.json({ enabled: true, recoveryCodes });
});

const disableSchema = z.object({ password: z.string().min(1).max(128), code: z.string().trim().min(6).max(20) });

router.post("/2fa/disable", requireAuth, requireAdminForTwoFactor, authSessionMutationRateLimit, async (req, res) => {
  const parsed = disableSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Enter your password and a code" });
  const user = req.user!;
  if (!user.twoFactorEnabledAt) return res.status(409).json({ error: "Two-factor sign-in is not on." });
  if (adminTwoFactorRequired()) return res.status(409).json({ error: "Two-factor sign-in is required for administrators and can't be turned off." });
  if (!(await compareLoginPassword(parsed.data.password, user.passwordHash))) return res.status(401).json({ error: "That password isn't right." });
  const result = await checkSecondFactor(user, parsed.data.code);
  if (!result.ok) return secondFactorError(res, result.reason);
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { twoFactorSecretEnc: null, twoFactorEnabledAt: null, twoFactorLastStep: null, twoFactorFailedCount: 0, twoFactorLockedUntil: null } }),
    prisma.userRecoveryCode.deleteMany({ where: { userId: user.id } }),
  ]);
  await logAudit({ actorUserId: user.id, action: "auth.two_factor_disabled", entityType: "User", entityId: user.id, metadata: { ip: requestIp(req) } });
  res.json({ enabled: false });
});

router.post("/2fa/recovery-codes", requireAuth, requireAdminForTwoFactor, authSessionMutationRateLimit, async (req, res) => {
  const parsed = codeOnlySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Enter a code from your authenticator app" });
  const user = req.user!;
  if (!user.twoFactorEnabledAt) return res.status(409).json({ error: "Two-factor sign-in is not on." });
  const result = await checkSecondFactor(user, parsed.data.code);
  if (!result.ok) return secondFactorError(res, result.reason);
  const recoveryCodes = await replaceRecoveryCodes(user.id);
  await logAudit({ actorUserId: user.id, action: "auth.recovery_codes_regenerated", entityType: "User", entityId: user.id, metadata: { ip: requestIp(req) } });
  res.json({ recoveryCodes });
});

// -------- Sign in with Google --------
// The browser gets a signed ID token from Google and posts it here. We verify it (signature,
// issuer, our own client id, expiry) and never trust the email unless Google says it is verified.

router.get("/google/config", (_req, res) => {
  res.json({ clientId: getGoogleClientId() });
});

const googleSchema = z.object({
  credential: z.string().min(20).max(8192),
  // Only used when this Google account has no ExhibitTix account yet.
  userType: z.enum(["visitor", "exhibitor", "organizer"]).optional(),
  phone: signupPhoneSchema.optional(),
  companyName: z.string().trim().min(2, "Business name must be at least 2 characters").max(160).optional(),
  acceptedTerms: z.boolean().optional(),
});

router.post("/google", signInCeiling, authRateLimit, async (req, res) => {
  const parsed = googleSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const input = parsed.data;

  const clientId = getGoogleClientId();
  if (!clientId) return res.status(503).json({ error: "Google sign-in isn't available right now." });

  let profile;
  try {
    profile = await verifyGoogleIdToken(input.credential, clientId);
  } catch (error) {
    if (!(error instanceof GoogleTokenError)) console.error("Google token check failed:", error);
    return res.status(401).json({ error: "We couldn't verify your Google sign-in. Please try again." });
  }
  if (!profile.emailVerified) {
    return res.status(401).json({ error: "Your Google account's email isn't verified, so we can't use it to sign in." });
  }

  let user = await prisma.user.findUnique({ where: { googleSubject: profile.subject } });
  let created = false;
  let linked = false;

  if (!user) {
    const sameEmail = await prisma.user.findUnique({ where: { email: profile.email } });
    if (sameEmail) {
      // Platform admins keep password sign-in: a Google account must never open the control plane.
      if (sameEmail.platformRole) {
        return res.status(409).json({
          error: "This account can only sign in with its password.",
          code: "GOOGLE_PASSWORD_REQUIRED",
        });
      }
      if (sameEmail.googleSubject && sameEmail.googleSubject !== profile.subject) {
        return res.status(409).json({ error: "A different Google account is already linked to this email." });
      }
      user = sameEmail;
      linked = true;
    }
  }

  if (user?.suspended) {
    await logAudit({ actorUserId: user.id, action: "auth.login_blocked_suspended", entityType: "User", entityId: user.id, metadata: { method: "google", ip: requestIp(req) } });
    return res.status(403).json({ error: "This account has been suspended" });
  }

  if (!user) {
    // First time with Google. Creating an account needs the same consent and role choice as sign-up.
    // Google has vouched for this person, so being sent to the sign-up form is not a failed attempt.
    identityProven(res);
    if (!input.userType || input.acceptedTerms !== true) {
      return res.status(404).json(GOOGLE_NO_ACCOUNT);
    }
    if (input.userType === "organizer" && !(await isOrganizerRegistrationAllowed())) {
      return res.status(403).json({ error: "New organizer registrations are temporarily disabled." });
    }
    try {
      user = await prisma.user.create({
        data: {
          email: profile.email,
          googleSubject: profile.subject,
          // No password: an unguessable hash nobody knows. "Forgot password" sets a real one.
          passwordHash: await bcrypt.hash(randomBytes(32).toString("hex"), 12),
          fullName: profile.name ?? profile.email.split("@")[0],
          userType: input.userType,
          phone: input.phone || null,
          termsAcceptedAt: new Date(),
          emailVerifiedAt: new Date(),
        },
      });
      created = true;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        return res.status(409).json({ error: "Please try again." });
      }
      throw error;
    }
    await recordTermsConsent(user.id, "google_signup");
    if (!(await provisionWorkspace(user.id, input.userType, input.companyName))) {
      return res.status(503).json({ error: "Organizer signup is temporarily unavailable. Please try again later." });
    }
  } else if (linked) {
    // An account that a counter made: the person needs to accept the terms, as for a new one.
    const firstVisit = user.guestSince !== null && user.termsAcceptedAt === null;
    if (firstVisit && input.acceptedTerms !== true) {
      identityProven(res);
      return res.status(404).json(GOOGLE_NO_ACCOUNT);
    }
    if (firstVisit && input.userType && input.userType !== "visitor") {
      identityProven(res);
      return res.status(409).json({ error: "This email address already holds event tickets as a visitor. Choose Visitor, or use another email address for your business.", code: "GUEST_ACCOUNT" });
    }
    const emailVerifiedAt = await claimUnverifiedAccount(user);
    user = await prisma.user.update({ where: { id: user.id }, data: { googleSubject: profile.subject, emailVerifiedAt } });
    if (firstVisit) user = await openGuestAccount(user.id);
  }

  identityProven(res);
  const token = await issueSession(user.id);
  await logAudit({
    actorUserId: user.id,
    action: created ? "auth.google_signup" : linked ? "auth.google_link" : "auth.login",
    entityType: "User",
    entityId: user.id,
    metadata: { method: "google", ip: requestIp(req) },
  });
  res.status(created ? 201 : 200).json({ token, user: await withRoles(user), created });
});

router.post("/logout", requireAuth, authSessionMutationRateLimit, async (req, res) => {
  const header = req.headers.authorization;
  const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : undefined;
  if (token) {
    try {
      const payload = verifyToken(token);
      await revokeAuthSession(payload.jti);
    } catch {
      // requireAuth already validated the current token; keep logout idempotent.
    }
  }
  await logAudit({ actorUserId: req.user!.id, action: "auth.logout", entityType: "User", entityId: req.user!.id });
  res.status(204).send();
});

router.post("/logout-all", requireAuth, authSessionMutationRateLimit, async (req, res) => {
  await revokeAllUserSessions(req.user!.id);
  await logAudit({ actorUserId: req.user!.id, action: "auth.logout_all", entityType: "User", entityId: req.user!.id });
  res.status(204).send();
});

// Recover only genuinely unprovisioned legacy organizer accounts. Never create a
// second tenant when any membership, invitation, or bootstrapped organizer exists.
router.post("/organizer-workspace/recover", requireAuth, authSessionMutationRateLimit, async (req, res) => {
  const user = req.user!;
  if (user.platformRole || user.userType !== "organizer") {
    return res.status(403).json({ error: "Only an organizer account can recover an organizer workspace." });
  }

  const existingMembership = await prisma.organizerMembership.findFirst({
    where: { userId: user.id },
    select: { id: true },
  });
  if (existingMembership) {
    return res.status(409).json({ error: "An organizer membership already exists for this account. No new workspace was created; an administrator must review the existing membership." });
  }

  const pendingInvitation = await prisma.organizerMembership.findFirst({
    where: { invitedEmail: user.email.toLowerCase(), userId: null, status: "invited" },
    select: { id: true },
  });
  if (pendingInvitation) {
    return res.status(409).json({ error: "An organizer invitation is pending for this email. Accept that invitation instead of creating another workspace." });
  }

  const existingOrganizer = await prisma.organizer.findUnique({
    where: { bootstrappedByUserId: user.id },
    select: { id: true },
  });
  if (existingOrganizer) {
    return res.status(409).json({ error: "An organizer record already exists for this account, but its membership is missing. Ask a platform administrator to repair the existing membership; no duplicate workspace was created." });
  }

  try {
    await resolveOrganizerId(user.id);
    return res.json({ user: await withRoles(user) });
  } catch (error) {
    console.error("Organizer workspace recovery failed:", error);
    return res.status(503).json({ error: "We couldn't restore your organizer workspace right now. Please try again later or contact support." });
  }
});

router.get("/me", requireAuth, async (req, res) => {
  res.json({ user: await withRoles(req.user!) });
});

const updateProfileSchema = z.object({
  fullName: z.string().trim().min(1, "Name is required").max(200),
  phone: z
    .string()
    .trim()
    .max(32)
    .regex(/^[0-9+()\-\s]*$/, "Phone number contains invalid characters")
    .nullish()
    .transform((v) => (v ? v : null)),
});

router.patch("/me", requireAuth, authSessionMutationRateLimit, async (req, res) => {
  const parsed = updateProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message });
  }
  const user = await prisma.user.update({
    where: { id: req.user!.id },
    data: { fullName: parsed.data.fullName, phone: parsed.data.phone },
  });
  res.json({ user: await withRoles(user) });
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required").max(128),
  newPassword: passwordSchema,
});

const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
});

// Always answers the same way, whether or not the email has an account.
// -------- Guest checkout: sign in with a one-time email code --------
// Only visitor accounts can sign in this way. Organizer, exhibitor and platform-admin accounts
// keep password sign-in, so a code sent to their inbox can't open a privileged workspace.

const emailCodeRequestSchema = z.object({ email: z.string().trim().toLowerCase().email().max(254) });

router.post("/email-code", accountRequestRateLimit, async (req, res) => {
  const parsed = emailCodeRequestSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Please enter a valid email address" });
  try {
    const result = await requestEmailLoginCode(parsed.data.email);
    if (!result.sent) {
      return res.status(429).json({ error: "We've just sent a code to this address. Wait a minute, then ask for a new one.", code: "EMAIL_CODE_THROTTLED" });
    }
  } catch (error) {
    console.error("Email code request failed:", error);
    return res.status(503).json({ error: "We couldn't send a code right now. Please try again." });
  }
  // Same response whether or not an account exists.
  res.status(202).json({ message: "If the address can receive email, a 6-digit code is on its way." });
});

const emailCodeVerifySchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code from the email"),
  fullName: z.string().trim().min(1).max(200).optional(),
  phone: signupPhoneSchema.optional(),
  acceptedTerms: z.boolean().optional(),
});

router.post("/email-code/verify", signInCeiling, authRateLimit, async (req, res) => {
  const parsed = emailCodeVerifySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { email, code, fullName, phone, acceptedTerms } = parsed.data;

  const existing = await prisma.user.findUnique({ where: { email } });
  // An account that a counter made for this address was never opened by anyone: for the person it is a new one.
  const firstVisit = !existing || (existing.guestSince !== null && existing.termsAcceptedAt === null);
  // Check what a new account needs before spending the code.
  if (firstVisit && (!fullName || acceptedTerms !== true)) {
    return res.status(400).json({ error: "Add your name and accept the Terms of Service and Privacy Policy to continue", code: "EMAIL_CODE_DETAILS_REQUIRED" });
  }

  const verified = await verifyEmailLoginCode(email, code);
  if (!verified.ok) {
    const message = verified.reason === "locked"
      ? "Too many wrong codes. Ask for a new code."
      : verified.reason === "expired"
        ? "This code has expired or was already used. Ask for a new code."
        : "That code isn't right. Check the email and try again.";
    return res.status(400).json({ error: message, code: `EMAIL_CODE_${verified.reason.toUpperCase()}` });
  }

  let user = existing;
  let created = false;
  if (user) {
    if (user.suspended) return res.status(403).json({ error: "This account has been suspended" });
    const roles = await getRoleContext(user);
    if (user.userType !== "visitor" || roles.platformAdmin || roles.organizer.length > 0 || roles.exhibitor.length > 0) {
      return res.status(409).json({
        error: "This email belongs to an organizer or exhibitor account. Sign in with your password to buy tickets.",
        code: "EMAIL_CODE_PASSWORD_REQUIRED",
      });
    }
  } else {
    try {
      user = await prisma.user.create({
        data: {
          email,
          // No password yet: an unguessable hash nobody knows. "Forgot password" sets a real one.
          passwordHash: await bcrypt.hash(randomBytes(32).toString("hex"), 12),
          fullName: fullName!,
          userType: "visitor",
          phone: phone || null,
          termsAcceptedAt: new Date(),
          emailVerifiedAt: new Date(),
        },
      });
      created = true;
    } catch (error) {
      // A concurrent request created the same account first (email is unique).
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        user = await prisma.user.findUnique({ where: { email } });
      } else {
        throw error;
      }
    }
    if (!user) return res.status(409).json({ error: "Please try again." });
  }

  if (!user.emailVerifiedAt) {
    const emailVerifiedAt = await claimUnverifiedAccount(user);
    user = { ...user, emailVerifiedAt };
  }
  if (created) await recordTermsConsent(user.id, "email_code_signup");
  else if (firstVisit) user = await openGuestAccount(user.id);
  await logAudit({
    actorUserId: user.id,
    action: created ? "auth.email_code_signup" : "auth.email_code_login",
    entityType: "User",
    entityId: user.id,
    metadata: { method: "email_code" },
  });
  identityProven(res);
  const token = await issueSession(user.id);
  res.status(created ? 201 : 200).json({ token, user: await withRoles(user), created });
});

// Email verification for accounts created with a password. Not a gate on buying or booking:
// it proves the address is real so notices, tickets and receipts reach the right person.
router.post("/verify-email/send", requireAuth, accountRequestRateLimit, async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
  if (!user) return res.status(401).json({ error: "Please sign in again." });
  if (user.emailVerifiedAt) return res.json({ verified: true });
  try {
    const result = await requestEmailLoginCode(user.email);
    if (!result.sent) {
      return res.status(429).json({ error: "We've just sent a code. Wait a minute, then ask for a new one.", code: "EMAIL_CODE_THROTTLED" });
    }
  } catch (error) {
    console.error("Email verification code failed:", error);
    return res.status(503).json({ error: "We couldn't send a code right now. Please try again." });
  }
  res.status(202).json({ verified: false, message: "A 6-digit code is on its way." });
});

const verifyEmailSchema = z.object({ code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code from the email") });

router.post("/verify-email", requireAuth, authRateLimit, async (req, res) => {
  const parsed = verifyEmailSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
  if (!user) return res.status(401).json({ error: "Please sign in again." });
  if (user.emailVerifiedAt) {
    identityProven(res);
    return res.json({ verified: true, user: await withRoles(user) });
  }

  const verified = await verifyEmailLoginCode(user.email, parsed.data.code);
  if (!verified.ok) {
    const message = verified.reason === "locked"
      ? "Too many wrong codes. Ask for a new code."
      : verified.reason === "expired"
        ? "This code has expired or was already used. Ask for a new code."
        : "That code isn't right. Check the email and try again.";
    return res.status(400).json({ error: message, code: `EMAIL_CODE_${verified.reason.toUpperCase()}` });
  }
  identityProven(res);
  const updated = await prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
  await logAudit({ actorUserId: user.id, action: "auth.email_verified", entityType: "User", entityId: user.id, metadata: { ip: requestIp(req) } });
  res.json({ verified: true, user: await withRoles(updated) });
});

// Change the sign-in email. The current password proves it is the owner, and a code sent to the NEW
// address proves they can read it. The old address gets a heads-up so a hijack does not go unnoticed.
const changeEmailSendSchema = z.object({
  newEmail: z.string().trim().toLowerCase().email("Enter a valid email address").max(254),
  password: z.string().min(1, "Enter your current password").max(128),
});
const changeEmailSchema = changeEmailSendSchema.extend({ code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code from the email") });

/**
 * Confirming a new address would open the tickets that were sent to the old one, which nobody has confirmed (lib/unprovenEmail.ts).
 */
const CONFIRM_OLD_EMAIL = { error: "A ticket was sent to the email address you have now. Confirm that address first, then change it.", code: "EMAIL_NOT_CONFIRMED" };

async function checkEmailChange(userId: string, newEmail: string, password: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return { ok: false, status: 401, body: { error: "Please sign in again." } } as const;
  if (user.platformRole) {
    return { ok: false, status: 403, body: { error: "Platform administrator emails can't be changed here." } } as const;
  }
  if (!(await compareLoginPassword(password, user.passwordHash))) {
    return { ok: false, status: 401, body: { error: "That password isn't right.", code: "WRONG_PASSWORD" } } as const;
  }
  if (newEmail === user.email.toLowerCase()) {
    return { ok: false, status: 400, body: { error: "That is already your email address." } } as const;
  }
  const taken = await prisma.user.findFirst({ where: { email: { equals: newEmail, mode: "insensitive" }, id: { not: user.id } }, select: { id: true } });
  if (taken) return { ok: false, status: 409, body: { error: "That email address is already used by another account.", code: "EMAIL_IN_USE" } } as const;
  if ((await hiddenTicketCount(prisma, user)) > 0) return { ok: false, status: 409, body: CONFIRM_OLD_EMAIL } as const;
  return { ok: true, user } as const;
}

router.post("/change-email/send", requireAuth, authRateLimit, async (req, res) => {
  const parsed = changeEmailSendSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const checked = await checkEmailChange(req.user!.id, parsed.data.newEmail, parsed.data.password);
  if (!checked.ok) return res.status(checked.status).json(checked.body);
  try {
    const result = await requestEmailLoginCode(parsed.data.newEmail, "change_email");
    if (!result.sent) {
      return res.status(429).json({ error: "We've just sent a code. Wait a minute, then ask for a new one.", code: "EMAIL_CODE_THROTTLED" });
    }
  } catch (error) {
    console.error("Change-email code failed:", error);
    return res.status(503).json({ error: "We couldn't send a code right now. Please try again." });
  }
  res.status(202).json({ message: "A 6-digit code is on its way to the new address." });
});

router.post("/change-email", requireAuth, authRateLimit, async (req, res) => {
  const parsed = changeEmailSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const checked = await checkEmailChange(req.user!.id, parsed.data.newEmail, parsed.data.password);
  if (!checked.ok) return res.status(checked.status).json(checked.body);
  const verified = await verifyEmailLoginCode(parsed.data.newEmail, parsed.data.code);
  if (!verified.ok) {
    const message = verified.reason === "locked"
      ? "Too many wrong codes. Ask for a new code."
      : verified.reason === "expired"
        ? "This code has expired or was already used. Ask for a new code."
        : "That code isn't right. Check the email and try again.";
    return res.status(400).json({ error: message, code: `EMAIL_CODE_${verified.reason.toUpperCase()}` });
  }
  const oldEmail = checked.user.email;
  let updated;
  try {
    updated = await prisma.$transaction(async (tx) => {
      // A ticket on its way to the old address waits for this lock, or is counted here.
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${checked.user.id} FOR UPDATE`;
      const user = await tx.user.findUniqueOrThrow({ where: { id: checked.user.id } });
      if ((await hiddenTicketCount(tx, user)) > 0) return null;
      return tx.user.update({ where: { id: user.id }, data: { email: parsed.data.newEmail, emailVerifiedAt: new Date() } });
    });
  } catch (error) {
    // The unique email index is the final guard if someone took the address a moment ago.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return res.status(409).json({ error: "That email address is already used by another account.", code: "EMAIL_IN_USE" });
    }
    throw error;
  }
  if (!updated) return res.status(409).json(CONFIRM_OLD_EMAIL);
  identityProven(res);
  // Anyone else signed in to this account (a stolen session, an old device) must not outlive an email change.
  // The session making the change stays signed in.
  let activeJti: string | null = null;
  try {
    activeJti = verifyToken((req.headers.authorization ?? "").slice(7).trim()).jti ?? null;
  } catch {
    activeJti = null;
  }
  if (activeJti) {
    await prisma.$executeRaw`
      UPDATE "auth_sessions"
      SET "revoked_at" = COALESCE("revoked_at", CURRENT_TIMESTAMP)
      WHERE "user_id" = ${checked.user.id} AND "jti" <> ${activeJti} AND "revoked_at" IS NULL
    `;
  }
  await logAudit({ actorUserId: checked.user.id, action: "auth.email_changed", entityType: "User", entityId: checked.user.id, metadata: { ip: requestIp(req) } });
  void sendEmailToAddress({
    to: oldEmail,
    content: {
      title: "Your ExhibitTix email address was changed",
      body: "The sign-in email on your ExhibitTix account was just changed. If this was you, nothing more to do. If it wasn't, reset your password right away and contact support.",
    },
  }).catch((error) => console.error("Email change notice failed:", error));
  res.json({ user: await withRoles(updated) });
});

router.post("/forgot-password", accountRequestRateLimit, async (req, res) => {
  const parsed = forgotPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Please enter a valid email address" });
  }
  try {
    await requestPasswordReset(parsed.data.email);
  } catch (error) {
    console.error("Password reset request failed:", error);
  }
  res.json({ message: "If an account exists for that email, a password reset link is on its way." });
});

const BAD_RESET_LINK = "This reset link is not complete. Open it again from the email, or ask for a new one";

const resetPasswordSchema = z.object({
  token: z.string().min(32, BAD_RESET_LINK).max(256, BAD_RESET_LINK),
  password: passwordSchema,
});

router.post("/reset-password", authRateLimit, async (req, res) => {
  const parsed = resetPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message });
  }
  const { token, password } = parsed.data;
  const invalid = () => res.status(400).json({ error: "This reset link is invalid or has expired. Please request a new one." });

  const record = await prisma.passwordResetToken.findUnique({ where: { tokenHash: hashResetToken(token) } });
  if (!record || record.usedAt || record.expiresAt.getTime() < Date.now()) return invalid();

  const passwordHash = await bcrypt.hash(password, 12);
  // Someone opening the account their counter tickets were kept in accepts the terms on that same page.
  let firstTerms = false;
  const consumed = await prisma.$transaction(async (tx) => {
    // Atomic single-use: only one concurrent request can flip usedAt.
    const claimed = await tx.passwordResetToken.updateMany({
      where: { id: record.id, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    });
    if (claimed.count !== 1) return false;
    const user = await tx.user.findUniqueOrThrow({ where: { id: record.userId }, select: { termsAcceptedAt: true } });
    await tx.user.update({ where: { id: record.userId }, data: { passwordHash, emailVerifiedAt: new Date(), guestSince: null, ...(user.termsAcceptedAt ? {} : { termsAcceptedAt: new Date() }) } });
    firstTerms = !user.termsAcceptedAt;
    // Anyone holding an old session (including whoever caused the reset) is signed out.
    await revokeAllUserSessions(record.userId, tx);
    return true;
  });
  if (!consumed) return invalid();
  identityProven(res);
  if (firstTerms) await recordTermsConsent(record.userId, "guest_account_opened");

  await logAudit({ actorUserId: record.userId, action: "auth.password_reset_completed", entityType: "User", entityId: record.userId, metadata: { ip: requestIp(req) } });
  res.json({ message: "Your password has been reset. You can now sign in." });
});

// Changing the password revokes every existing session (including this one)
// and returns a fresh token so the caller stays signed in on this device only.
router.post("/change-password", requireAuth, passwordChangeRateLimit, async (req, res) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message });
  }
  const { currentPassword, newPassword } = parsed.data;

  const valid = await bcrypt.compare(currentPassword, req.user!.passwordHash);
  if (!valid) {
    return res.status(400).json({ error: "Current password is incorrect" });
  }
  if (currentPassword === newPassword) {
    return res.status(400).json({ error: "New password must be different from the current password" });
  }

  const passwordHash = await bcrypt.hash(newPassword, 12);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: req.user!.id }, data: { passwordHash } });
    await revokeAllUserSessions(req.user!.id, tx);
  });
  const token = await issueSession(req.user!.id);
  await logAudit({ actorUserId: req.user!.id, action: "auth.password_changed", entityType: "User", entityId: req.user!.id, metadata: { ip: requestIp(req) } });
  res.json({ token });
});

export default router;
