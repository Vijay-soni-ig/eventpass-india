import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { createInvitationToken, hashInvitationToken } from "../src/lib/teamInvitations";
import { getOrganizerEntitlement, teamSeatWhere } from "../src/lib/entitlementService";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, setSubscription } from "./helpers/entitlementFixtures";

// An expired organizer invitation used to stay "invited" forever: it showed as sent, held a plan seat, and blocked
// inviting the same email again. It can now be resent, re-invited, and no longer takes a seat.

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

const headers = (token: string) => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" });

async function expiredInvitation(organizerId: string, email: string) {
  return prisma.organizerMembership.create({
    data: {
      organizerId, invitedEmail: email, userId: null, role: "scanner", status: "invited",
      invitationTokenHash: hashInvitationToken(createInvitationToken()),
      invitationExpiresAt: new Date(Date.now() - 60_000),
    },
  });
}

test("an expired invitation can be resent: new link, new expiry, listed with its expiry", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "resend-owner", ts);
  organizerIds.push(owner.organizerId);
  const invite = await expiredInvitation(owner.organizerId, `resend-${ts}@example.com`);

  const list = await fetch(`${baseUrl}/api/organizer-members/${owner.organizerId}`, { headers: headers(owner.token) }).then((r) => r.json());
  const listed = list.members.find((m: { id: string }) => m.id === invite.id);
  assert.ok(listed.invitationExpiresAt, "the list carries the expiry so the page can say it expired");

  const res = await fetch(`${baseUrl}/api/organizer-members/${owner.organizerId}/member/${invite.id}/resend`, { method: "POST", headers: headers(owner.token), body: "{}" });
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  const after = await prisma.organizerMembership.findUniqueOrThrow({ where: { id: invite.id } });
  assert.notEqual(after.invitationTokenHash, invite.invitationTokenHash, "the old link stops working");
  assert.ok(after.invitationExpiresAt! > new Date(Date.now() + 6 * 86_400_000));
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "organizer_member.invitation_resent", entityId: invite.id } }));

  // Only pending invitations can be resent.
  const ownerMembership = await prisma.organizerMembership.findFirstOrThrow({ where: { organizerId: owner.organizerId, userId: owner.userId } });
  const notPending = await fetch(`${baseUrl}/api/organizer-members/${owner.organizerId}/member/${ownerMembership.id}/resend`, { method: "POST", headers: headers(owner.token), body: "{}" });
  assert.equal(notPending.status, 404);
});

test("inviting the same email again reuses an expired invitation instead of refusing", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "reinvite-owner", ts);
  organizerIds.push(owner.organizerId);
  const email = `reinvite-${ts}@example.com`;
  const invite = await expiredInvitation(owner.organizerId, email);

  const res = await fetch(`${baseUrl}/api/organizer-members/${owner.organizerId}`, { method: "POST", headers: headers(owner.token), body: JSON.stringify({ invitedEmail: email, role: "finance" }) });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  assert.equal(body.member.id, invite.id, "the same row is reused, not a duplicate");
  assert.equal(body.member.role, "finance");
  assert.equal(await prisma.organizerMembership.count({ where: { organizerId: owner.organizerId, invitedEmail: email } }), 1);

  // A live invitation still blocks a duplicate.
  const again = await fetch(`${baseUrl}/api/organizer-members/${owner.organizerId}`, { method: "POST", headers: headers(owner.token), body: JSON.stringify({ invitedEmail: email, role: "finance" }) });
  assert.equal(again.status, 409);
});

test("expired invitations do not take a team seat, and resending one checks the plan limit", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "seat-owner", ts);
  organizerIds.push(owner.organizerId);
  await setSubscription(owner.organizerId, "free", "active");
  const plan = await prisma.subscription.findFirstOrThrow({ where: { organizerId: owner.organizerId }, orderBy: { createdAt: "desc" }, include: { plan: true } });
  const limit = plan.plan.teamMemberLimit;
  assert.ok(limit !== null && limit >= 1, "the free plan limits team seats");

  const expired = await expiredInvitation(owner.organizerId, `seat-expired-${ts}@example.com`);
  const seats = await prisma.organizerMembership.count({ where: teamSeatWhere(owner.organizerId) });
  assert.equal(seats, 1, "only the owner holds a seat");

  // Fill the remaining seats with live invitations, then resending the expired one goes over the limit.
  for (let i = seats; i < limit; i++) {
    await prisma.organizerMembership.create({
      data: { organizerId: owner.organizerId, invitedEmail: `seat-live-${i}-${ts}@example.com`, userId: null, role: "scanner", status: "invited", invitationTokenHash: hashInvitationToken(createInvitationToken()), invitationExpiresAt: new Date(Date.now() + 86_400_000) },
    });
  }
  const res = await fetch(`${baseUrl}/api/organizer-members/${owner.organizerId}/member/${expired.id}/resend`, { method: "POST", headers: headers(owner.token), body: "{}" });
  assert.equal(res.status, 409, await res.text());

  const entitlement = await getOrganizerEntitlement(owner.organizerId);
  const team = entitlement.usage.find((u) => u.resource === "team_member");
  assert.equal(team?.currentUsage, limit, "usage counts members and live invitations only, not the expired one");
});

test("a member without team permission cannot resend", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "resend-scanner", ts);
  organizerIds.push(owner.organizerId);
  const invite = await expiredInvitation(owner.organizerId, `resend-denied-${ts}@example.com`);
  await prisma.organizerMembership.updateMany({ where: { userId: owner.userId }, data: { role: "scanner" } });
  const res = await fetch(`${baseUrl}/api/organizer-members/${owner.organizerId}/member/${invite.id}/resend`, { method: "POST", headers: headers(owner.token), body: "{}" });
  assert.equal(res.status, 403);
});
