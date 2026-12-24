import { Router } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { requireAuth, requirePlatformAdmin } from "../middleware/auth";
import { platformAdminMutationRateLimit } from "../middleware/rateLimit";
import { logAudit } from "../lib/audit";
import { AREA_KEYS, PLATFORM_AREAS, STAFF_ROLES, isPlatformStaffRole, platformAccess, storedPlatformPermissions, type PlatformPermissions } from "../lib/platformRoles";
import { compareLoginPassword } from "../lib/authCredentials";
import { revokeAllUserSessions } from "../lib/authSession";

/**
 * Super admin accounts. Until now the only way to add or recover an admin was a one-off script and the database.
 * Every change here needs the caller's own password again and a written reason, and is audited. An admin cannot
 * change their own access here, and the last admin can never be removed.
 */
const router = Router();
router.use(requireAuth, requirePlatformAdmin);

/** The areas and each role's starting set, for the tick boxes. */
router.get("/permission-options", (_req, res) => {
  res.json({
    areas: PLATFORM_AREAS.map(({ key, label, canManage }) => ({ key, label, canManage })),
    roles: Object.fromEntries(STAFF_ROLES.map((role) => [role, platformAccess(role)])),
  });
});

router.get("/", async (req, res) => {
  const admins = await prisma.user.findMany({
    where: { platformRole: { not: null } },
    orderBy: { createdAt: "asc" },
    select: { id: true, email: true, fullName: true, platformRole: true, platformPermissions: true, suspended: true, emailVerifiedAt: true, twoFactorEnabledAt: true, createdAt: true },
  });
  res.json({
    admins: admins.map((a) => ({
      id: a.id,
      email: a.email,
      fullName: a.fullName,
      role: a.platformRole,
      /** What a staff member can do per area; `custom` says it differs from their role. */
      access: isPlatformStaffRole(a.platformRole) ? platformAccess(a.platformRole, a.platformPermissions) : null,
      custom: a.platformPermissions !== null,
      suspended: a.suspended,
      emailVerified: a.emailVerifiedAt !== null,
      twoFactorEnabled: a.twoFactorEnabledAt !== null,
      createdAt: a.createdAt,
      isYou: a.id === req.user!.id,
    })),
  });
});

const guard = z.object({
  password: z.string().min(1).max(128),
  reason: z.string().trim().min(5, "Say why (at least 5 characters)").max(500),
});
const ROLE = z.enum(["super_admin", "support", "finance"]);
const PERMISSIONS = z
  .record(z.string(), z.enum(["view", "manage"]))
  .refine((value) => Object.keys(value).every((key) => AREA_KEYS.includes(key)), "Unknown admin area")
  .nullable()
  .optional();
const grantSchema = guard.extend({ email: z.string().trim().toLowerCase().email().max(254), role: ROLE.default("super_admin"), permissions: PERMISSIONS }).strict();
const roleSchema = guard.extend({ role: ROLE, permissions: PERMISSIONS }).strict();
const changeSchema = guard.strict();

async function confirmCaller(req: import("express").Request, password: string) {
  return compareLoginPassword(password, req.user!.passwordHash);
}

router.post("/", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = grantSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  if (!(await confirmCaller(req, parsed.data.password))) return res.status(401).json({ error: "That password isn't right." });
  const target = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  if (!target) return res.status(404).json({ error: "No account with that email. Ask them to sign up first." });
  if (target.platformRole) return res.status(409).json({ error: "That person is already an administrator." });
  if (target.suspended) return res.status(409).json({ error: "That account is suspended." });
  if (!target.emailVerifiedAt) return res.status(409).json({ error: "They must confirm their email address before they can be made an administrator." });
  const permissions = storedPlatformPermissions(parsed.data.role, parsed.data.permissions as PlatformPermissions | null | undefined);
  await prisma.user.update({ where: { id: target.id }, data: { platformRole: parsed.data.role, platformPermissions: permissions ?? Prisma.DbNull } });
  await logAudit({ actorUserId: req.user!.id, action: "platform.admin_granted", entityType: "User", entityId: target.id, metadata: { email: target.email, role: parsed.data.role, permissions, reason: parsed.data.reason } });
  res.status(201).json({ id: target.id });
});

router.post("/:id/remove", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = changeSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  if (req.params.id === req.user!.id) return res.status(409).json({ error: "You can't remove your own admin access. Ask another administrator." });
  if (!(await confirmCaller(req, parsed.data.password))) return res.status(401).json({ error: "That password isn't right." });
  const removed = await prisma.$transaction(async (tx) => {
    // Lock the admin rows so two removals can't both pass the "not the last admin" check.
    await tx.$queryRaw`SELECT "id" FROM "users" WHERE "platformRole" IS NOT NULL FOR UPDATE`;
    const target = await tx.user.findFirst({ where: { id: req.params.id, platformRole: { not: null } } });
    if (!target) return { error: 404 as const };
    const count = await tx.user.count({ where: { platformRole: "super_admin", suspended: false } });
    if (target.platformRole === "super_admin" && count <= 1) return { error: 409 as const };
    await tx.user.update({ where: { id: target.id }, data: { platformRole: null, platformPermissions: Prisma.DbNull } });
    await revokeAllUserSessions(target.id, tx);
    return { target };
  });
  if (!removed.target) {
    return res.status(removed.error === 404 ? 404 : 409).json({ error: removed.error === 404 ? "Administrator not found" : "At least one administrator must remain." });
  }
  await logAudit({ actorUserId: req.user!.id, action: "platform.admin_removed", entityType: "User", entityId: removed.target.id, metadata: { email: removed.target.email, reason: parsed.data.reason } });
  res.json({ ok: true });
});

/** Change someone's access level. The last full administrator can't be demoted, and nobody changes their own. */
router.post("/:id/role", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = roleSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  if (req.params.id === req.user!.id) return res.status(409).json({ error: "You can't change your own access level. Ask another administrator." });
  if (!(await confirmCaller(req, parsed.data.password))) return res.status(401).json({ error: "That password isn't right." });
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "users" WHERE "platformRole" IS NOT NULL FOR UPDATE`;
    const target = await tx.user.findFirst({ where: { id: req.params.id, platformRole: { not: null } } });
    if (!target) return { status: 404 as const };
    if (target.platformRole === "super_admin" && parsed.data.role !== "super_admin" && (await tx.user.count({ where: { platformRole: "super_admin", suspended: false } })) <= 1) return { status: 409 as const };
    // New ticks win; otherwise the person starts again from the role's own set.
    const permissions = storedPlatformPermissions(parsed.data.role, parsed.data.permissions as PlatformPermissions | null | undefined);
    await tx.user.update({ where: { id: target.id }, data: { platformRole: parsed.data.role, platformPermissions: permissions ?? Prisma.DbNull } });
    await revokeAllUserSessions(target.id, tx);
    return { status: 200 as const, target, permissions };
  });
  if (result.status !== 200) return res.status(result.status).json({ error: result.status === 404 ? "Administrator not found" : "At least one full administrator must remain." });
  await logAudit({ actorUserId: req.user!.id, action: "platform.admin_role_changed", entityType: "User", entityId: result.target.id, metadata: { email: result.target.email, from: result.target.platformRole, to: parsed.data.role, previousPermissions: result.target.platformPermissions, permissions: result.permissions, reason: parsed.data.reason } });
  res.json({ ok: true });
});

/** For an administrator who lost their phone and recovery codes. They sign in with their password, then set 2FA up again. */
router.post("/:id/reset-2fa", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = changeSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  if (req.params.id === req.user!.id) return res.status(409).json({ error: "Use Settings > Sign-in security to change your own two-factor sign-in." });
  if (!(await confirmCaller(req, parsed.data.password))) return res.status(401).json({ error: "That password isn't right." });
  const target = await prisma.user.findFirst({ where: { id: req.params.id, platformRole: { not: null } } });
  if (!target) return res.status(404).json({ error: "Administrator not found" });
  await prisma.$transaction([
    prisma.user.update({ where: { id: target.id }, data: { twoFactorSecretEnc: null, twoFactorEnabledAt: null, twoFactorLastStep: null, twoFactorFailedCount: 0, twoFactorLockedUntil: null } }),
    prisma.userRecoveryCode.deleteMany({ where: { userId: target.id } }),
  ]);
  await revokeAllUserSessions(target.id);
  await logAudit({ actorUserId: req.user!.id, action: "platform.admin_two_factor_reset", entityType: "User", entityId: target.id, metadata: { email: target.email, reason: parsed.data.reason } });
  res.json({ ok: true });
});

export default router;
