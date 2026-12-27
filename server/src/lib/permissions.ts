import type { OrganizerMemberRole, ExhibitorMemberRole, Prisma } from "@prisma/client";

// ----------------------------------------------------------------------------
// Centralized permission system. Every route in this API checks access
// through can(role, permission) instead of ad-hoc `userType`/`ownerId`
// comparisons. Roles are always resolved from real membership rows
// (OrganizerMembership / ExhibitorMembership / User.platformRole) — never
// from a single flat field.
// ----------------------------------------------------------------------------

export type Role =
  | "PLATFORM_ADMIN"
  | "ORGANIZER_OWNER"
  | "ORGANIZER_ADMIN"
  | "ORGANIZER_OPERATIONS"
  | "ORGANIZER_FINANCE"
  | "ORGANIZER_MARKETING"
  | "ORGANIZER_SCANNER"
  | "EXHIBITOR_OWNER"
  | "EXHIBITOR_ADMIN"
  | "EXHIBITOR_STAFF"
  | "VISITOR";

export type Permission =
  | "exhibition:create"
  | "exhibition:update"
  | "exhibition:delete"
  | "exhibition:view"
  // ETX-EVENT-001C — the universal Event API's own permission set. Kept
  // deliberately separate from exhibition:* (a distinct resource now, even
  // where it happens to be EXHIBITION-typed underneath) — never reused as a
  // substitute for exhibition:* and never weakens it.
  | "event:create"
  | "event:update"
  | "event:delete"
  | "event:view"
  | "venue:manage"
  | "venue:view"
  | "registration:view"
  | "registration:manage"
  | "ticketType:manage"
  // Sell tickets at the counter and give guest tickets.
  | "ticket:sell"
  | "stall:manage"
  | "booking:view"
  | "payment:view"
  | "exhibitorPayment:view"
  | "payment:manage"
  // Connect/replace/disconnect the organizer's own gateway account, which
  // decides where ticket and stall money goes. Owner only.
  | "paymentAccount:manage"
  // Buy a plan from ExhibitTix (spends the organizer's money). Owner only.
  | "plan:purchase"
  | "scanner:use"
  | "checkin:override"
  | "organizerMember:manage"
  | "organizerMember:view"
  | "organizerProfile:manage"
  | "organizerGallery:manage"
  | "exhibitionExhibitor:manage"
  | "exhibitionExhibitor:view"
  | "eventExhibitor:manage"
  | "eventExhibitor:view"
  | "exhibitorBusiness:manage"
  | "exhibitorBusiness:view"
  | "exhibitorMember:manage"
  | "exhibitorMember:view"
  | "lead:capture"
  | "lead:manage"
  | "lead:view"
  | "lead:export"
  | "lead:analytics"
  | "document:manage"
  | "document:view"
  | "platform:manage"
  | "dashboard:view"
  | "dashboard:manage"
  | "whatsappCampaign:view"
  | "whatsappCampaign:manage";

// PLATFORM_ADMIN is handled as a wildcard in can() below, not listed here.
export const ROLE_PERMISSIONS: Record<Exclude<Role, "PLATFORM_ADMIN">, Permission[]> = {
  // Phase 21C: organizer roles get lead:view/lead:export (the same
  // permission names already used exhibitor-side) alongside the pre-existing
  // lead:analytics — a full lead list/detail/export for an organizer,
  // authorized through organizerIdsWithPermission exactly like every other
  // organizer permission, never through exhibitorBusinessIdsWithPermission.
  // This does not change what an exhibitor's own lead:view/lead:export
  // grants them, and does not let an organizer see another organizer's
  // leads (still scoped to organizerId, same as everything else here).
  ORGANIZER_OWNER: [
    "exhibition:create", "exhibition:update", "exhibition:delete", "exhibition:view",
    "event:create", "event:update", "event:delete", "event:view", "venue:manage", "venue:view",
    "ticketType:manage", "ticket:sell", "stall:manage", "booking:view", "payment:view", "payment:manage", "scanner:use",
    "checkin:override", "lead:manage", "lead:analytics", "lead:view", "lead:export",
    "organizerMember:manage", "organizerMember:view", "organizerProfile:manage", "organizerGallery:manage",
    "exhibitionExhibitor:manage", "exhibitionExhibitor:view", "eventExhibitor:manage", "eventExhibitor:view", "registration:view", "registration:manage",
    "dashboard:view", "dashboard:manage", "whatsappCampaign:view", "whatsappCampaign:manage",
    "paymentAccount:manage", "plan:purchase",
  ],
  ORGANIZER_ADMIN: [
    "exhibition:create", "exhibition:update", "exhibition:delete", "exhibition:view",
    "event:create", "event:update", "event:delete", "event:view", "venue:manage", "venue:view",
    "ticketType:manage", "ticket:sell", "stall:manage", "booking:view", "payment:view", "payment:manage", "scanner:use",
    "checkin:override", "lead:manage", "lead:analytics", "lead:view", "lead:export",
    "organizerMember:manage", "organizerMember:view", "organizerProfile:manage", "organizerGallery:manage",
    "exhibitionExhibitor:manage", "exhibitionExhibitor:view", "eventExhibitor:manage", "eventExhibitor:view", "registration:view", "registration:manage",
    "dashboard:view", "dashboard:manage", "whatsappCampaign:view", "whatsappCampaign:manage",
  ],
  // Operations runs the show day-to-day, but has no visibility into money
  // and cannot manage who's on the team.
  ORGANIZER_OPERATIONS: [
    "exhibition:create", "exhibition:update", "exhibition:delete", "exhibition:view",
    "event:create", "event:update", "event:delete", "event:view", "venue:manage", "venue:view",
    "ticketType:manage", "ticket:sell", "stall:manage", "booking:view", "scanner:use", "lead:manage",
    "organizerMember:view",
    "exhibitionExhibitor:manage", "exhibitionExhibitor:view", "eventExhibitor:manage", "eventExhibitor:view", "registration:view", "registration:manage",
    "dashboard:view",
  ],
  // Finance sees money and bookings, but gets no operational permissions
  // (cannot edit exhibitions, tickets, stalls, or scan) — requirement: a
  // finance role must not automatically receive operational permissions.
  ORGANIZER_FINANCE: [
    "exhibition:view", "event:view", "venue:view", "booking:view", "payment:view", "payment:manage",
    "organizerMember:view", "exhibitionExhibitor:view", "dashboard:view",
  ],
  // Marketing reads lead conversion and registrations, and runs the WhatsApp
  // campaigns; it sees no money and changes no event setup.
  ORGANIZER_MARKETING: [
    "exhibition:view", "event:view", "venue:view", "organizerMember:view", "exhibitionExhibitor:view", "registration:view", "lead:analytics", "lead:view", "dashboard:view",
    "whatsappCampaign:view", "whatsappCampaign:manage",
  ],
  // Scanner can see exhibition context (to know what they're scanning for)
  // and scan, nothing else.
  ORGANIZER_SCANNER: [
    "exhibition:view", "event:view", "venue:view", "scanner:use", "dashboard:view",
  ],
  // Exhibitors hold scanner:use on their own tenant axis (exhibitor membership), never through
  // organizerIdsWithPermission/OrganizerMembership: it is not organizer access.
  EXHIBITOR_OWNER: [
    "exhibitorBusiness:manage", "exhibitorBusiness:view",
    "exhibitorMember:manage", "exhibitorMember:view", "exhibitorPayment:view", "dashboard:view", "dashboard:manage",
    "exhibitionExhibitor:manage", "exhibitionExhibitor:view", "eventExhibitor:manage", "eventExhibitor:view",
    "document:manage", "document:view",
    "lead:capture", "lead:manage", "lead:view", "lead:export",
    "scanner:use", "checkin:override",
  ],
  EXHIBITOR_ADMIN: [
    "exhibitorBusiness:manage", "exhibitorBusiness:view",
    "exhibitorMember:manage", "exhibitorMember:view", "exhibitorPayment:view",
    "exhibitionExhibitor:manage", "exhibitionExhibitor:view", "eventExhibitor:manage", "eventExhibitor:view",
    "document:manage", "document:view",
    "lead:capture", "lead:manage", "lead:view", "lead:export",
    "scanner:use", "checkin:override",
  ],
  // Staff can work the stall (capture/view leads, scan tickets) but cannot
  // manage the business profile, the team, upload/delete documents, export
  // lead data in bulk, or authorize a re-entry override.
  EXHIBITOR_STAFF: [
    "exhibitorBusiness:view", "dashboard:view",
    "exhibitionExhibitor:view", "eventExhibitor:view",
    "document:view",
    "lead:capture", "lead:view",
    "scanner:use",
  ],
  // A visitor has no organizer/exhibitor permissions at all. Their access to
  // their own bookings is an ownership check (buyerUserId), not a
  // permission check — a fundamentally different axis, handled at the
  // route level rather than through this matrix.
  VISITOR: [],
};

export function can(role: Role, permission: Permission): boolean {
  if (role === "PLATFORM_ADMIN") return true;
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function organizerRoleToRole(role: OrganizerMemberRole): Role {
  switch (role) {
    case "owner": return "ORGANIZER_OWNER";
    case "admin": return "ORGANIZER_ADMIN";
    case "operations": return "ORGANIZER_OPERATIONS";
    case "finance": return "ORGANIZER_FINANCE";
    case "marketing": return "ORGANIZER_MARKETING";
    case "scanner": return "ORGANIZER_SCANNER";
  }
}

export function exhibitorRoleToRole(role: ExhibitorMemberRole): Role {
  switch (role) {
    case "owner": return "EXHIBITOR_OWNER";
    case "admin": return "EXHIBITOR_ADMIN";
    case "staff": return "EXHIBITOR_STAFF";
  }
}

// ----------------------------------------------------------------------------
// Per-person permissions. A membership can carry its own list, which replaces
// the role's set. Always check a real member with organizerCan/exhibitorCan,
// never with the role alone: both types require customPermissions, so a query
// that forgets to select it does not compile.
// ----------------------------------------------------------------------------

export type OrganizerAccess = { role: OrganizerMemberRole; customPermissions: Prisma.JsonValue };
export type ExhibitorAccess = { role: ExhibitorMemberRole; customPermissions: Prisma.JsonValue };

/** Moving money to another gateway account and buying plans stay with owners. */
export const OWNER_ONLY_PERMISSIONS: Permission[] = ["paymentAccount:manage", "plan:purchase"];

export const ORGANIZER_GRANTABLE: Permission[] = ROLE_PERMISSIONS.ORGANIZER_OWNER.filter((p) => !OWNER_ONLY_PERMISSIONS.includes(p));
export const EXHIBITOR_GRANTABLE: Permission[] = [...ROLE_PERMISSIONS.EXHIBITOR_OWNER];

/** Changing something is useless without seeing it, so the matching view permission always comes with it. */
const IMPLIES: Partial<Record<Permission, Permission>> = {
  "event:create": "event:view", "event:update": "event:view", "event:delete": "event:view",
  "exhibition:create": "exhibition:view", "exhibition:update": "exhibition:view", "exhibition:delete": "exhibition:view",
  "venue:manage": "venue:view",
  "registration:manage": "registration:view",
  "payment:manage": "payment:view",
  "organizerMember:manage": "organizerMember:view",
  "exhibitionExhibitor:manage": "exhibitionExhibitor:view",
  "eventExhibitor:manage": "eventExhibitor:view",
  "dashboard:manage": "dashboard:view",
  "whatsappCampaign:manage": "whatsappCampaign:view",
  "exhibitorBusiness:manage": "exhibitorBusiness:view",
  "exhibitorMember:manage": "exhibitorMember:view",
  "document:manage": "document:view",
  "lead:manage": "lead:view", "lead:export": "lead:view", "lead:capture": "lead:view",
  "checkin:override": "scanner:use",
};

function effective(role: Role, isOwner: boolean, custom: Prisma.JsonValue, grantable: Permission[]): Permission[] {
  if (isOwner || !Array.isArray(custom)) return ROLE_PERMISSIONS[role as Exclude<Role, "PLATFORM_ADMIN">];
  return grantable.filter((permission) => custom.includes(permission));
}

export function organizerPermissions(member: OrganizerAccess): Permission[] {
  return effective(organizerRoleToRole(member.role), member.role === "owner", member.customPermissions, ORGANIZER_GRANTABLE);
}

export function exhibitorPermissions(member: ExhibitorAccess): Permission[] {
  return effective(exhibitorRoleToRole(member.role), member.role === "owner", member.customPermissions, EXHIBITOR_GRANTABLE);
}

export function organizerCan(member: OrganizerAccess, permission: Permission): boolean {
  return organizerPermissions(member).includes(permission);
}

export function exhibitorCan(member: ExhibitorAccess, permission: Permission): boolean {
  return exhibitorPermissions(member).includes(permission);
}

/**
 * The list to store for what was ticked, or null when it is the role's own set (so the person keeps
 * following the role as it gains features). `requested` must already be limited to grantable values.
 */
export function customPermissionsFor(role: Role, requested: Permission[] | null | undefined): Permission[] | null {
  if (!requested) return null;
  const set = new Set<Permission>(requested);
  for (const permission of requested) {
    const implied = IMPLIES[permission];
    if (implied) set.add(implied);
  }
  const defaults = ROLE_PERMISSIONS[role as Exclude<Role, "PLATFORM_ADMIN">];
  if (set.size === defaults.length && defaults.every((p) => set.has(p))) return null;
  return [...set].sort();
}

/** Seeing the dashboard is not a power, and not every managing role lists it. */
const HARMLESS: Permission[] = ["dashboard:view", "dashboard:manage"];

/** Nobody may give, change or remove more access than they hold themselves. */
export function isWithin(target: Permission[], caller: Permission[]): boolean {
  return target.every((permission) => HARMLESS.includes(permission) || caller.includes(permission));
}

export const BEYOND_YOUR_ACCESS = "You can't manage access you don't have yourself. Ask an owner.";
