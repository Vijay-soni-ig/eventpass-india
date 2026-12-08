import { recordTermsConsent } from "../lib/consent";
import { Request, Router } from "express";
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
import { resolveAuthAttemptLimit } from "../lib/authRateLimitConfig";
import { isOrganizerRegistrationAllowed } from "../lib/platformPolicy";
import { compareLoginPassword } from "../lib/authCredentials";
import { hashResetToken, requestPasswordReset } from "../lib/passwordReset";
import { requestEmailLoginCode, verifyEmailLoginCode } from "../lib/emailLoginCode";
import { logAudit } from "../lib/audit";
import { randomBytes } from "crypto";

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

async function issueSession(userId: string): Promise<string> {
  const token = signToken({ userId });
  const payload = verifyToken(token);
  await createAuthSession(userId, token, payload.jti);
  void pruneExpiredAuthSessions().catch(() => undefined);
  return token;
}

const router = Router();

const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: resolveAuthAttemptLimit(),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: authRateLimitKey,
  message: { error: "Too many attempts. Please try again later." },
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

router.post("/signup", authRateLimit, async (req, res) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message });
  }
  const { email, password, fullName, userType, phone, companyName } = parsed.data;

  if (userType === "organizer" && !(await isOrganizerRegistrationAllowed())) {
    return res.status(403).json({ error: "New organizer registrations are temporarily disabled." });
  }

  const existing = await prisma.user.findUnique({ where: { email } });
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

  if (userType === "exhibitor" && companyName) {
    try {
      await prisma.exhibitorBusiness.create({
        data: {
          ownerId: user.id,
          companyName,
          memberships: { create: { userId: user.id, role: "owner", status: "active" } },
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
      await resolveOrganizerId(user.id);
    } catch (error) {
      // Organizer provisioning is part of signup. If a required deployment
      // dependency (for example the Starter plan seed) is missing, do not
      // leave a half-created user that can never retry with the same email.
      // resolveOrganizerId() rolls back its own organizer transaction; this
      // cleanup removes the user created above.
      try {
        await prisma.user.delete({ where: { id: user.id } });
      } catch {
        // Preserve the original provisioning failure for logging/response.
      }
      console.error("Organizer signup provisioning failed:", error);
      return res.status(503).json({
        error: "Organizer signup is temporarily unavailable. Please try again later.",
      });
    }
  }

  const token = await issueSession(user.id);
  await logAudit({ actorUserId: user.id, action: "auth.signup", entityType: "User", entityId: user.id, metadata: { userType, ip: requestIp(req) } });
  res.status(201).json({ token, user: await withRoles(user) });
});

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(128),
});

router.post("/login", authRateLimit, async (req, res) => {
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

  const token = await issueSession(user.id);
  await logAudit({ actorUserId: user.id, action: "auth.login", entityType: "User", entityId: user.id, metadata: { method: "password", ip: requestIp(req) } });
  res.json({ token, user: await withRoles(user) });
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

router.post("/email-code", authRateLimit, async (req, res) => {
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

router.post("/email-code/verify", authRateLimit, async (req, res) => {
  const parsed = emailCodeVerifySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { email, code, fullName, phone, acceptedTerms } = parsed.data;

  const existing = await prisma.user.findUnique({ where: { email } });
  // Check what a new account needs before spending the code.
  if (!existing && (!fullName || acceptedTerms !== true)) {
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

  if (created) await recordTermsConsent(user.id, "email_code_signup");
  await logAudit({
    actorUserId: user.id,
    action: created ? "auth.email_code_signup" : "auth.email_code_login",
    entityType: "User",
    entityId: user.id,
    metadata: { method: "email_code" },
  });
  const token = await issueSession(user.id);
  res.status(created ? 201 : 200).json({ token, user: await withRoles(user), created });
});

router.post("/forgot-password", authRateLimit, async (req, res) => {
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

const resetPasswordSchema = z.object({
  token: z.string().min(32).max(256),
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
  const consumed = await prisma.$transaction(async (tx) => {
    // Atomic single-use: only one concurrent request can flip usedAt.
    const claimed = await tx.passwordResetToken.updateMany({
      where: { id: record.id, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    });
    if (claimed.count !== 1) return false;
    await tx.user.update({ where: { id: record.userId }, data: { passwordHash } });
    // Anyone holding an old session (including whoever caused the reset) is signed out.
    await revokeAllUserSessions(record.userId, tx);
    return true;
  });
  if (!consumed) return invalid();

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
