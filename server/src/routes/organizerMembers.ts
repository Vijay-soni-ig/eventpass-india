import { Router } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";
import { organizerMemberMutationRateLimit } from "../middleware/rateLimit";
import { organizerCan, organizerRoleToRole, organizerPermissions, customPermissionsFor, isWithin, BEYOND_YOUR_ACCESS, ORGANIZER_GRANTABLE, ROLE_PERMISSIONS, type OrganizerAccess, type Permission } from "../lib/permissions";
import { lockOrganizerForEntitlement, assertCanInviteTeamMember, EntitlementError, sendEntitlementError, logEntitlementBlocked } from "../lib/entitlementService";
import { createInvitationToken, hashInvitationToken, invitationExpiresAt, invitationUrl } from "../lib/teamInvitations";
import { sendTeamInvitationEmail } from "../lib/notificationProviders";
import { logAudit } from "../lib/audit";

const router = Router();
router.use(requireAuth);

// API responses intentionally omit invitation token hashes and internal lifecycle metadata.
const organizerMembershipResponseSelect = {
  id: true,
  organizerId: true,
  userId: true,
  invitedEmail: true,
  role: true,
  customPermissions: true,
  status: true,
  invitationExpiresAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.OrganizerMembershipSelect;

async function getCaller(organizerId: string, userId: string) {
  const membership = await prisma.organizerMembership.findFirst({
    where: { organizerId, userId, status: "active", organizer: { suspended: false } },
    select: { role: true, customPermissions: true },
  });
  return membership;
}

function canManageMembers(caller: OrganizerAccess | null) {
  return !!caller && organizerCan(caller, "organizerMember:manage");
}

/** The permission list to store for an invitation or change; owners never carry one. */
function storedPermissions(role: OrganizerAccess["role"], requested: Permission[] | null | undefined) {
  return role === "owner" ? null : customPermissionsFor(organizerRoleToRole(role), requested);
}

function assertWithinCaller(caller: OrganizerAccess, ...targets: OrganizerAccess[]) {
  for (const target of targets) {
    if (!isWithin(organizerPermissions(target), organizerPermissions(caller))) throw new Error(BEYOND_YOUR_ACCESS);
  }
}

function isOwner(caller: OrganizerAccess | null) {
  return caller?.role === "owner";
}

async function assertOwnerRoleInvariant(
  tx: Prisma.TransactionClient,
  organizerId: string,
  callerRole: OrganizerAccess | null,
  targetRole: string,
  targetStatus: string,
  targetWasActiveOwner: boolean,
) {
  if ((targetRole === "owner" || targetWasActiveOwner) && !isOwner(callerRole)) {
    throw new Error("Only an organizer owner can assign, modify, or remove an owner membership");
  }

  const removesActiveOwner = targetWasActiveOwner && targetStatus !== "active";
  const demotesActiveOwner = targetWasActiveOwner && targetRole !== "owner";
  if (removesActiveOwner || demotesActiveOwner) {
    const activeOwnerCount = await tx.organizerMembership.count({
      where: { organizerId, role: "owner", status: "active" },
    });
    if (activeOwnerCount <= 1) {
      throw new Error("An organizer must retain at least one active owner");
    }
  }
}

/** What can be ticked for a person and what each role starts with, so the team screen never keeps its own copy. */
router.get("/permission-options", (_req, res) => {
  const roles = (["admin", "operations", "finance", "marketing", "scanner"] as const).map((role) => [role, ROLE_PERMISSIONS[organizerRoleToRole(role) as keyof typeof ROLE_PERMISSIONS]]);
  res.json({ grantable: ORGANIZER_GRANTABLE, roles: Object.fromEntries(roles) });
});

router.get("/", async (req, res) => {
  const memberships = await prisma.organizerMembership.findMany({
    where: { userId: req.user!.id },
    select: {
      ...organizerMembershipResponseSelect,
      organizer: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: "asc" },
  });
  res.json({ memberships });
});

router.get("/:organizerId", async (req, res) => {
  // Serialize the directory read with membership mutations, then revalidate
  // caller access so revocation or role downgrade cannot race this response.
  const result = await prisma.$transaction(async (tx) => {
    await lockOrganizerForEntitlement(tx, req.params.organizerId);
    const currentCaller = await tx.organizerMembership.findFirst({
      where: {
        organizerId: req.params.organizerId,
        userId: req.user!.id,
        status: "active",
        organizer: { suspended: false },
      },
      select: { role: true, customPermissions: true },
    });
    if (!currentCaller) return { kind: "not_found" as const };
    if (!organizerCan(currentCaller, "organizerMember:view")) {
      return { kind: "forbidden" as const };
    }

    const members = await tx.organizerMembership.findMany({
      where: { organizerId: req.params.organizerId },
      // Who each joined member is, so the team list can name members who were never invited
      // by email (the owner). Visible only to members allowed to view the team.
      select: { ...organizerMembershipResponseSelect, user: { select: { fullName: true, email: true } } },
      orderBy: { createdAt: "asc" },
    });
    return { kind: "ok" as const, members };
  });

  if (result.kind === "not_found") {
    return res.status(404).json({ error: "Organizer not found" });
  }
  if (result.kind === "forbidden") {
    return res.status(403).json({ error: "Permission to view organizer members is required" });
  }
  res.json({ members: result.members });
});

const inviteSchema = z.object({
  invitedEmail: z.string().email(),
  role: z.enum(["owner", "admin", "operations", "finance", "marketing", "scanner"]),
  permissions: z.array(z.enum(ORGANIZER_GRANTABLE as [Permission, ...Permission[]])).max(80).nullable().optional(),
});

router.post("/:organizerId", organizerMemberMutationRateLimit, async (req, res) => {
  const caller = await getCaller(req.params.organizerId, req.user!.id);
  if (!canManageMembers(caller)) return res.status(403).json({ error: "Owner or admin access required" });
  const parsed = inviteSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  if (parsed.data.role === "owner" && !isOwner(caller)) {
    return res.status(403).json({ error: "Only an organizer owner can invite another owner" });
  }

  const invitedEmail = parsed.data.invitedEmail.trim().toLowerCase();
  const token = createInvitationToken();
  const customPermissions = storedPermissions(parsed.data.role, parsed.data.permissions);
  try {
    const member = await prisma.$transaction(async (tx) => {
      // Serialize invitation creation per organizer, then re-check against
      // current state inside the lock. The pre-lock read alone permits two
      // concurrent requests to create duplicate pending invitations.
      await lockOrganizerForEntitlement(tx, req.params.organizerId);
      // Authorization can change while this request waits for the lock. Re-read
      // the caller's active membership before creating an invitation.
      const currentCaller = await tx.organizerMembership.findFirst({
        where: { organizerId: req.params.organizerId, userId: req.user!.id, status: "active", organizer: { suspended: false } },
        select: { role: true, customPermissions: true },
      });
      if (!currentCaller || !canManageMembers(currentCaller)) {
        throw new Error("Membership permissions changed; refresh and try again");
      }
      if (parsed.data.role === "owner" && currentCaller.role !== "owner") {
        throw new Error("Only an organizer owner can invite another owner");
      }
      assertWithinCaller(currentCaller, { role: parsed.data.role, customPermissions });
      const now = new Date();
      const existing = await tx.organizerMembership.findMany({
        // The owner, and anyone added without an invitation, has an account but no invited email.
        where: { organizerId: req.params.organizerId, status: { in: ["active", "invited"] }, OR: [{ invitedEmail }, { user: { email: invitedEmail } }] },
        select: { id: true, userId: true, status: true, invitationExpiresAt: true },
        orderBy: { createdAt: "desc" },
      });
      const blocking = existing.find((membership) =>
        membership.status === "active" ||
        membership.userId !== null ||
        membership.invitationExpiresAt === null ||
        membership.invitationExpiresAt >= now,
      );
      if (blocking) throw new Error("A team membership already exists for this email");
      await assertCanInviteTeamMember(tx, req.params.organizerId);
      // An expired invitation must not block the email for good. Reuse its row with a new link and expiry, so the
      // old link can no longer be accepted.
      const expired = existing.find((membership) => membership.status === "invited" && membership.userId === null);
      if (expired) {
        return tx.organizerMembership.update({
          where: { id: expired.id },
          data: {
            role: parsed.data.role,
            customPermissions: customPermissions ?? Prisma.DbNull,
            invitationTokenHash: hashInvitationToken(token),
            invitationExpiresAt: invitationExpiresAt(),
            invitationAcceptedAt: null,
          },
          select: {
            ...organizerMembershipResponseSelect,
            organizer: { select: { name: true } },
          },
        });
      }
      return tx.organizerMembership.create({
        data: {
          organizerId: req.params.organizerId,
          invitedEmail,
          userId: null,
          role: parsed.data.role,
          customPermissions: customPermissions ?? Prisma.DbNull,
          status: "invited",
          invitationTokenHash: hashInvitationToken(token),
          invitationExpiresAt: invitationExpiresAt(),
        },
        select: {
          ...organizerMembershipResponseSelect,
          organizer: { select: { name: true } },
        },
      });
    });
    const delivery = await sendTeamInvitationEmail({
      recipientEmail: invitedEmail,
      organizationName: member.organizer.name,
      role: parsed.data.role,
      invitationUrl: invitationUrl(token),
    });
    if (!delivery.success) {
      // The provider may report failure after the recipient has already accepted.
      // Only remove the still-pending invitation; never delete an activated membership.
      await prisma.organizerMembership.deleteMany({
        where: { id: member.id, status: "invited", userId: null },
      });
      return res.status(503).json({ error: "Invitation could not be delivered. Please try again later." });
    }
    await logAudit({
      actorUserId: req.user!.id,
      action: "organizer_member.invitation_sent",
      entityType: "OrganizerMembership",
      entityId: member.id,
      metadata: {
        organizerId: req.params.organizerId,
        invitedEmail,
        role: member.role,
      },
    });
    res.status(201).json({ member });
  } catch (err) {
    if (err instanceof Error && err.message === "A team membership already exists for this email") {
      return res.status(409).json({ error: err.message });
    }
    if (err instanceof Error && (err.message === "Membership permissions changed; refresh and try again" || err.message === BEYOND_YOUR_ACCESS)) {
      return res.status(403).json({ error: err.message });
    }
    if (err instanceof Error && err.message === "Only an organizer owner can invite another owner") {
      return res.status(403).json({ error: err.message });
    }
    if (err instanceof EntitlementError) {
      await logEntitlementBlocked(req.params.organizerId, req.user!.id, err);
      return sendEntitlementError(res, err, { organizerId: req.params.organizerId });
    }
    throw err;
  }
});

// Send a pending invitation again with a new link and a fresh 7-day expiry; the old link stops working.
router.post("/:organizerId/member/:id/resend", organizerMemberMutationRateLimit, async (req, res) => {
  const { organizerId, id } = req.params;
  const caller = await getCaller(organizerId, req.user!.id);
  if (!canManageMembers(caller)) return res.status(403).json({ error: "Owner or admin access required" });

  const token = createInvitationToken();
  try {
    const invitation = await prisma.$transaction(async (tx) => {
      await lockOrganizerForEntitlement(tx, organizerId);
      const currentCaller = await tx.organizerMembership.findFirst({
        where: { organizerId, userId: req.user!.id, status: "active", organizer: { suspended: false } },
        select: { role: true, customPermissions: true },
      });
      if (!currentCaller || !canManageMembers(currentCaller)) {
        throw new Error("Membership permissions changed; refresh and try again");
      }
      const target = await tx.organizerMembership.findFirst({
        where: { id, organizerId },
        select: { id: true, status: true, userId: true, invitedEmail: true, role: true, customPermissions: true, invitationExpiresAt: true },
      });
      if (!target || target.status !== "invited" || target.userId !== null || !target.invitedEmail) {
        throw new Error("Pending invitation not found");
      }
      if (target.role === "owner" && currentCaller.role !== "owner") {
        throw new Error("Only an organizer owner can resend an owner invitation");
      }
      assertWithinCaller(currentCaller, target);
      // An expired invitation held no seat; sending it again takes one, so the plan limit applies.
      if (target.invitationExpiresAt !== null && target.invitationExpiresAt < new Date()) {
        await assertCanInviteTeamMember(tx, organizerId);
      }
      return tx.organizerMembership.update({
        where: { id: target.id },
        data: { invitationTokenHash: hashInvitationToken(token), invitationExpiresAt: invitationExpiresAt() },
        select: { ...organizerMembershipResponseSelect, organizer: { select: { name: true } } },
      });
    });

    const delivery = await sendTeamInvitationEmail({
      recipientEmail: invitation.invitedEmail!,
      organizationName: invitation.organizer.name,
      role: invitation.role,
      invitationUrl: invitationUrl(token),
    });
    if (!delivery.success) {
      return res.status(503).json({ error: "Invitation could not be delivered. You can safely try again." });
    }
    await logAudit({
      actorUserId: req.user!.id,
      action: "organizer_member.invitation_resent",
      entityType: "OrganizerMembership",
      entityId: invitation.id,
      metadata: { organizerId, invitedEmail: invitation.invitedEmail, role: invitation.role, invitationExpiresAt: invitation.invitationExpiresAt?.toISOString() ?? null },
    });
    const { organizer: _organizer, ...member } = invitation;
    return res.json({ member });
  } catch (err) {
    if (err instanceof Error && (err.message === "Membership permissions changed; refresh and try again" || err.message === BEYOND_YOUR_ACCESS)) return res.status(403).json({ error: err.message });
    if (err instanceof Error && err.message === "Only an organizer owner can resend an owner invitation") return res.status(403).json({ error: err.message });
    if (err instanceof Error && err.message === "Pending invitation not found") return res.status(404).json({ error: err.message });
    if (err instanceof EntitlementError) {
      await logEntitlementBlocked(organizerId, req.user!.id, err);
      return sendEntitlementError(res, err, { organizerId });
    }
    throw err;
  }
});

// Membership status is controlled by the invitation lifecycle endpoints, not by
// generic role edits. Arbitrary status changes can bypass acceptance or strand members.
const updateSchema = z.object({
  role: z.enum(["owner", "admin", "operations", "finance", "marketing", "scanner"]).optional(),
  permissions: z.array(z.enum(ORGANIZER_GRANTABLE as [Permission, ...Permission[]])).max(80).nullable().optional(),
}).strict().refine((data) => Object.keys(data).length > 0, {
  message: "At least one supported field must be provided",
});

router.patch("/member/:id", organizerMemberMutationRateLimit, async (req, res) => {
  const target = await prisma.organizerMembership.findUnique({ where: { id: req.params.id } });
  if (!target) return res.status(404).json({ error: "Member not found" });

  const caller = await getCaller(target.organizerId, req.user!.id);
  if (!canManageMembers(caller)) return res.status(403).json({ error: "Owner or admin access required" });

  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  try {
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM organizers WHERE id = ${target.organizerId} FOR UPDATE`;
      // Revalidate caller and target after acquiring the same lock used by
      // membership mutations; the pre-transaction authorization may be stale.
      const currentCaller = await tx.organizerMembership.findFirst({
        where: { organizerId: target.organizerId, userId: req.user!.id, status: "active", organizer: { suspended: false } },
        select: { role: true, customPermissions: true },
      });
      if (!currentCaller || !canManageMembers(currentCaller)) {
        throw new Error("Membership permissions changed; refresh and try again");
      }
      const currentTarget = await tx.organizerMembership.findUnique({ where: { id: target.id } });
      if (!currentTarget) throw new Error("Member not found");
      const nextRole = parsed.data.role ?? currentTarget.role;
      // New ticks win; otherwise a role change starts again from the new role's own set.
      const nextPermissions = nextRole === "owner" ? null
        : parsed.data.permissions !== undefined ? storedPermissions(nextRole, parsed.data.permissions)
        : nextRole !== currentTarget.role ? null
        : currentTarget.customPermissions;
      await assertOwnerRoleInvariant(
        tx,
        currentTarget.organizerId,
        currentCaller,
        parsed.data.role ?? currentTarget.role,
        currentTarget.status,
        currentTarget.role === "owner" && currentTarget.status === "active",
      );
      assertWithinCaller(currentCaller, currentTarget, { role: nextRole, customPermissions: nextPermissions });
      const member = await tx.organizerMembership.update({
        where: { id: currentTarget.id },
        data: { role: nextRole, customPermissions: nextPermissions ?? Prisma.DbNull },
        select: organizerMembershipResponseSelect,
      });
      return { member, previousRole: currentTarget.role, previousPermissions: currentTarget.customPermissions };
    });
    const permissionsChanged = JSON.stringify(updated.previousPermissions) !== JSON.stringify(updated.member.customPermissions);
    if (updated.previousRole !== updated.member.role || permissionsChanged) {
      await logAudit({
        actorUserId: req.user!.id,
        action: updated.previousRole !== updated.member.role ? "organizer_member.role_changed" : "organizer_member.permissions_changed",
        entityType: "OrganizerMembership",
        entityId: updated.member.id,
        metadata: {
          organizerId: updated.member.organizerId,
          userId: updated.member.userId,
          invitedEmail: updated.member.invitedEmail,
          previousRole: updated.previousRole,
          newRole: updated.member.role,
          previousPermissions: updated.previousPermissions,
          newPermissions: updated.member.customPermissions,
        },
      });
    }
    res.json({ member: updated.member });
  } catch (err) {
    if (err instanceof Error && /owner membership|active owner/.test(err.message)) {
      return res.status(409).json({ error: err.message });
    }
    if (err instanceof Error && (err.message === "Membership permissions changed; refresh and try again" || err.message === BEYOND_YOUR_ACCESS)) {
      return res.status(403).json({ error: err.message });
    }
    if (err instanceof Error && err.message === "Member not found") return res.status(404).json({ error: err.message });
    throw err;
  }
});

router.delete("/member/:id", organizerMemberMutationRateLimit, async (req, res) => {
  const target = await prisma.organizerMembership.findUnique({ where: { id: req.params.id } });
  if (!target) return res.status(404).json({ error: "Member not found" });

  const caller = await getCaller(target.organizerId, req.user!.id);
  if (!canManageMembers(caller)) return res.status(403).json({ error: "Owner or admin access required" });

  try {
    const removed = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM organizers WHERE id = ${target.organizerId} FOR UPDATE`;
      const currentCaller = await tx.organizerMembership.findFirst({
        where: { organizerId: target.organizerId, userId: req.user!.id, status: "active", organizer: { suspended: false } },
        select: { role: true, customPermissions: true },
      });
      if (!currentCaller || !canManageMembers(currentCaller)) {
        throw new Error("Membership permissions changed; refresh and try again");
      }
      const currentTarget = await tx.organizerMembership.findUnique({ where: { id: target.id } });
      if (!currentTarget) throw new Error("Member not found");
      await assertOwnerRoleInvariant(
        tx,
        currentTarget.organizerId,
        currentCaller,
        currentTarget.role,
        "deleted",
        currentTarget.role === "owner" && currentTarget.status === "active",
      );
      assertWithinCaller(currentCaller, currentTarget);
      await tx.organizerMembership.delete({ where: { id: currentTarget.id } });
      return currentTarget;
    });
    await logAudit({
      actorUserId: req.user!.id,
      action: "organizer_member.revoked",
      entityType: "OrganizerMembership",
      entityId: removed.id,
      metadata: {
        organizerId: removed.organizerId,
        userId: removed.userId,
        previousRole: removed.role,
        previousStatus: removed.status,
      },
    });
    res.status(204).end();
  } catch (err) {
    if (err instanceof Error && /owner membership|active owner/.test(err.message)) {
      return res.status(409).json({ error: err.message });
    }
    if (err instanceof Error && (err.message === "Membership permissions changed; refresh and try again" || err.message === BEYOND_YOUR_ACCESS)) {
      return res.status(403).json({ error: err.message });
    }
    if (err instanceof Error && err.message === "Member not found") return res.status(404).json({ error: err.message });
    throw err;
  }
});

export default router;
