import { prisma } from "./prisma";
import { organizerCan, exhibitorCan, organizerPermissions, exhibitorPermissions, organizerRoleToRole, exhibitorRoleToRole, type Permission } from "./permissions";
import type { User } from "@prisma/client";

export function isPlatformAdmin(user: User): boolean {
  return user.platformRole === "super_admin";
}

/**
 * Organizer ids the user has an active membership in whose role grants the
 * given permission. A Platform Admin gets every organizer (global access),
 * everyone else only the organizers where their own membership role passes
 * can(). An empty array means "no access to any organizer for this action".
 */
export async function organizerIdsWithPermission(user: User, permission: Permission): Promise<string[]> {
  if (isPlatformAdmin(user)) {
    const all = await prisma.organizer.findMany({ select: { id: true } });
    return all.map((o) => o.id);
  }
  const memberships = await prisma.organizerMembership.findMany({
    // A suspended organizer's own members lose access entirely — this is
    // what makes platform admin's activate/deactivate a real control, not
    // a cosmetic flag. Their membership rows are untouched (so reactivating
    // restores exactly what they had), only resolution is blocked.
    where: { userId: user.id, status: "active", organizer: { suspended: false } },
    select: { organizerId: true, role: true, customPermissions: true },
  });
  return memberships.filter((m) => organizerCan(m, permission)).map((m) => m.organizerId);
}

/** Same idea, scoped to ExhibitorBusiness / ExhibitorMembership. */
export async function exhibitorBusinessIdsWithPermission(user: User, permission: Permission): Promise<string[]> {
  if (isPlatformAdmin(user)) {
    const all = await prisma.exhibitorBusiness.findMany({ select: { id: true } });
    return all.map((b) => b.id);
  }
  const memberships = await prisma.exhibitorMembership.findMany({
    // A suspended exhibitor business's own members lose access entirely —
    // mirrors organizerIdsWithPermission's identical suspended-organizer
    // check above.
    where: { userId: user.id, status: "active", business: { suspended: false } },
    select: { exhibitorBusinessId: true, role: true, customPermissions: true },
  });
  return memberships.filter((m) => exhibitorCan(m, permission)).map((m) => m.exhibitorBusinessId);
}

// Deliberately NOT filtered by organizer.suspended — this answers "does the
// user already have a membership at all" so callers deny access with a
// clear error instead of silently bootstrapping a second organizer for
// someone whose real one is merely suspended (see organizerIdsWithPermission
// for the check that actually excludes suspended organizers).
export async function hasAnyOrganizerMembership(userId: string): Promise<boolean> {
  const count = await prisma.organizerMembership.count({ where: { userId, status: "active" } });
  return count > 0;
}

export async function hasAnyExhibitorMembership(userId: string): Promise<boolean> {
  const count = await prisma.exhibitorMembership.count({ where: { userId, status: "active" } });
  return count > 0;
}

/** Full role context for a user, used to build the /api/auth/me response. */
export async function getRoleContext(user: User) {
  // Platform admins have global access and do not need tenant membership
  // resolution for authentication, routing, or platform authorization.
  // Short-circuit these organizer/exhibitor queries so a platform-admin
  // login is not blocked by tenant membership data or a slow tenant query.
  if (isPlatformAdmin(user)) {
    return {
      platformAdmin: true,
      organizer: [],
      exhibitor: [],
    };
  }

  const [organizerMemberships, exhibitorMemberships] = await Promise.all([
    prisma.organizerMembership.findMany({
      where: { userId: user.id, status: "active", organizer: { suspended: false } },
      select: { organizerId: true, role: true, customPermissions: true, organizer: { select: { name: true } } },
      // Oldest first, so screens that act on "your first organizer" always mean the same one.
      orderBy: [{ createdAt: "asc" }, { organizerId: "asc" }],
    }),
    prisma.exhibitorMembership.findMany({
      where: { userId: user.id, status: "active", business: { suspended: false } },
      select: { exhibitorBusinessId: true, role: true, customPermissions: true, business: { select: { companyName: true } } },
      orderBy: [{ createdAt: "asc" }, { exhibitorBusinessId: "asc" }],
    }),
  ]);

  return {
    platformAdmin: false,
    organizer: organizerMemberships.map((m) => ({
      organizerId: m.organizerId,
      name: m.organizer.name,
      role: organizerRoleToRole(m.role),
      permissions: organizerPermissions(m),
    })),
    exhibitor: exhibitorMemberships.map((m) => ({
      exhibitorBusinessId: m.exhibitorBusinessId,
      name: m.business.companyName,
      role: exhibitorRoleToRole(m.role),
      permissions: exhibitorPermissions(m),
    })),
  };
}

export type RoleContext = Awaited<ReturnType<typeof getRoleContext>>;
