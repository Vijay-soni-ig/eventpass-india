// Per-person permissions for organizer and exhibitor team members.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import {
  ROLE_PERMISSIONS,
  customPermissionsFor,
  organizerPermissions,
} from "../src/lib/permissions";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const businessIds: string[] = [];
const userIds: string[] = [];

before(async () => { ({ baseUrl, stop } = await startTestServer()); });
after(async () => {
  await cleanupOrganizers(organizerIds);
  await prisma.exhibitorMembership.deleteMany({ where: { exhibitorBusinessId: { in: businessIds } } });
  await prisma.exhibitorBusiness.deleteMany({ where: { id: { in: businessIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await stop();
});

const api = (path: string, token: string, method = "GET", body?: unknown) =>
  fetch(`${baseUrl}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `custom-perms-${ts}-${randomUUID()}` },
    body: body ? JSON.stringify(body) : undefined,
  });

async function person(label: string) {
  const email = `custom-perms-${label}-${ts}@example.com`;
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `custom-perms-${label}-${ts}` },
    body: JSON.stringify({ email, password: "TestPassword123!", fullName: label, userType: "visitor" }),
  });
  assert.equal(res.status, 201);
  const { token } = (await res.json()) as { token: string };
  const { id } = await prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
  userIds.push(id);
  return { id, token };
}

test("a ticked list replaces the role's set, implies viewing, and owners ignore it", () => {
  assert.deepEqual(customPermissionsFor("ORGANIZER_FINANCE", ["payment:manage"]), ["payment:manage", "payment:view"]);
  assert.equal(customPermissionsFor("ORGANIZER_SCANNER", [...ROLE_PERMISSIONS.ORGANIZER_SCANNER]), null, "the role's own set is not stored");
  assert.deepEqual(organizerPermissions({ role: "admin", customPermissions: ["event:view"] }), ["event:view"]);
  assert.deepEqual(organizerPermissions({ role: "owner", customPermissions: ["event:view"] }), ROLE_PERMISSIONS.ORGANIZER_OWNER);
  assert.deepEqual(organizerPermissions({ role: "scanner", customPermissions: ["plan:purchase"] }), [], "owner-only powers can never be ticked");
});

test("organizer: ticks are enforced on the server and nobody can hand out more than they hold", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "custom-perms-owner", ts);
  organizerIds.push(owner.organizerId);
  const join = async (label: string, role: "admin" | "operations" | "scanner") => {
    const user = await person(label);
    const membership = await prisma.organizerMembership.create({ data: { organizerId: owner.organizerId, userId: user.id, role, status: "active" } });
    return { ...user, membershipId: membership.id };
  };
  const admin = await join("org-admin", "admin");
  const lead = await join("org-lead", "scanner");
  const helper = await join("org-helper", "scanner");
  const team = `/api/organizer-members/${owner.organizerId}`;
  const member = (id: string) => `/api/organizer-members/member/${id}`;

  const options = (await (await api("/api/organizer-members/permission-options", lead.token)).json()) as { grantable: string[]; roles: Record<string, string[]> };
  assert.ok(!options.grantable.includes("plan:purchase"));
  assert.deepEqual(options.roles.scanner, ROLE_PERMISSIONS.ORGANIZER_SCANNER);

  // A scanner cannot see the team until the owner ticks it.
  assert.equal((await api(team, lead.token)).status, 403);
  const granted = await api(member(lead.membershipId), owner.token, "PATCH", { permissions: [...ROLE_PERMISSIONS.ORGANIZER_SCANNER, "organizerMember:manage"] });
  assert.equal(granted.status, 200);
  assert.equal((await api(team, lead.token)).status, 200);
  const me = (await (await api("/api/auth/me", lead.token)).json()) as { user: { roles: { organizer: { permissions: string[] }[] } } };
  assert.deepEqual([...me.user.roles.organizer[0].permissions].sort(), [...ROLE_PERMISSIONS.ORGANIZER_SCANNER, "organizerMember:manage", "organizerMember:view"].sort());

  // They manage the team now, but only within what they hold.
  assert.equal((await api(member(lead.membershipId), lead.token, "PATCH", { permissions: ["payment:view"] })).status, 403, "no self-promotion");
  assert.equal((await api(member(helper.membershipId), lead.token, "PATCH", { role: "admin" })).status, 403, "cannot promote beyond themselves");
  assert.equal((await api(member(admin.membershipId), lead.token, "PATCH", { permissions: [] })).status, 403, "cannot cut down someone above them");
  assert.equal((await api(member(admin.membershipId), lead.token, "DELETE")).status, 403, "cannot remove someone above them");
  assert.equal((await api(team, lead.token, "POST", { invitedEmail: `invitee-${ts}@example.com`, role: "admin" })).status, 403);
  assert.equal((await api(member(helper.membershipId), lead.token, "PATCH", { permissions: ["scanner:use"] })).status, 200);

  assert.equal((await api(member(helper.membershipId), owner.token, "PATCH", { permissions: ["plan:purchase"] })).status, 400);

  // Removing a tick takes the power away at once, including on the locked check-in path.
  const event = await prisma.event.findFirstOrThrow({ where: { organizerId: owner.organizerId } });
  const zones = `/api/event-ticket-check-ins/zones?eventId=${event.id}`;
  assert.equal((await api(zones, admin.token)).status, 200);
  assert.equal((await api(member(admin.membershipId), owner.token, "PATCH", { permissions: ["event:view"] })).status, 200);
  assert.equal((await api(zones, admin.token)).status, 403);
  assert.equal((await api(team, admin.token)).status, 403);

  // Choosing a role again starts from that role's own set.
  const reset = await api(member(admin.membershipId), owner.token, "PATCH", { role: "operations" });
  assert.equal(((await reset.json()) as { member: { customPermissions: unknown } }).member.customPermissions, null);
  assert.equal((await api(zones, admin.token)).status, 200);
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "organizer_member.permissions_changed", entityId: lead.membershipId } }));
});

test("exhibitor: the same rules hold for business teams", async () => {
  const owner = await person("ex-owner");
  const staff = await person("ex-staff");
  const other = await person("ex-other");
  const business = await prisma.exhibitorBusiness.create({
    data: { ownerId: owner.id, companyName: "Custom Perms Co", memberships: { create: { userId: owner.id, role: "owner", status: "active" } } },
  });
  businessIds.push(business.id);
  const add = (userId: string, role: "admin" | "staff") => prisma.exhibitorMembership.create({ data: { exhibitorBusinessId: business.id, userId, role, status: "active" } });
  const staffRow = await add(staff.id, "staff");
  const adminRow = await add(other.id, "admin");
  const team = `/api/exhibitor-members/${business.id}`;
  const member = (id: string) => `/api/exhibitor-members/member/${id}`;

  assert.equal((await api(team, staff.token)).status, 403);
  assert.equal((await api(member(staffRow.id), owner.token, "PATCH", { permissions: ["exhibitorMember:manage", "document:view"] })).status, 200);
  assert.equal((await api(team, staff.token)).status, 200);
  assert.equal((await api(member(adminRow.id), staff.token, "DELETE")).status, 403);
  assert.equal((await api(member(staffRow.id), staff.token, "PATCH", { role: "admin" })).status, 403);

  assert.equal((await api(member(adminRow.id), owner.token, "PATCH", { permissions: ["exhibitorBusiness:view"] })).status, 200);
  assert.equal((await api(team, other.token)).status, 403);
});
