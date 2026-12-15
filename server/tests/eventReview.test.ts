import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

/** Pre-live review: a new organizer's first event waits for a super admin; approval trusts the organizer. */
const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
let adminToken: string;
const organizerIds: string[] = [];
const eventIds: string[] = [];
const userIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `review-admin:${ts}` },
    body: JSON.stringify({ email: `review-admin-${ts}@example.com`, password: "TestPassword123!", fullName: "Review Admin", userType: "visitor" }),
  }).then((r) => r.json()) as { token: string; user: { id: string } };
  userIds.push(signup.user.id);
  await prisma.user.update({ where: { id: signup.user.id }, data: { platformRole: "super_admin" } });
  adminToken = signup.token;
});

after(async () => {
  try {
    await prisma.platformSettings.update({ where: { id: "singleton" }, data: { requireEventReview: false } }).catch(() => undefined);
    await prisma.$executeRaw`DELETE FROM notification_deliveries WHERE intent_id IN (SELECT id FROM notification_intents WHERE idempotency_key LIKE 'event-review:%' AND entity_id = ANY(${eventIds}::text[]))`;
    await prisma.$executeRaw`DELETE FROM notification_intents WHERE idempotency_key LIKE 'event-review:%' AND entity_id = ANY(${eventIds}::text[])`;
    await prisma.auditLog.deleteMany({ where: { entityId: { in: eventIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.auditLog.deleteMany({ where: { actorUserId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("eventReview cleanup failed", error);
  } finally {
    await stop();
  }
});

const hdr = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Test-Rate-Limit-Key": `review:${Math.random()}` });
const call = async (token: string, method: string, path: string, body?: unknown) => {
  const res = await fetch(`${baseUrl}${path}`, { method, headers: hdr(token), body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => ({})) as { event?: { id: string }; events?: Array<{ id: string }>; code?: string } };
};
const draft = async (token: string, title: string) => {
  const res = await call(token, "POST", "/api/events", { eventType: "CONFERENCE", title: `${title} ${ts}`, status: "DRAFT", visibility: "public", venue: "Hall A", city: "Pune", startDate: "2027-03-01", endDate: "2027-03-02" });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  eventIds.push(res.body.event!.id);
  return res.body.event!.id as string;
};

test("review is off by default, then gates the first event until a super admin approves", async () => {
  const org = await bootstrapOrganizer(baseUrl, "review-org", ts);
  organizerIds.push(org.organizerId);
  const first = await draft(org.token, "Review one");

  // Off: publishing works as before.
  await prisma.platformSettings.upsert({ where: { id: "singleton" }, update: { requireEventReview: false }, create: { id: "singleton" } });
  const offDraft = await draft(org.token, "Review off");
  assert.equal((await call(org.token, "POST", `/api/events/${offDraft}/publish`)).status, 200);
  await prisma.organizer.update({ where: { id: org.organizerId }, data: { eventReviewTrustedAt: null } });

  // Only a super admin can switch it on.
  assert.equal((await call(org.token, "PATCH", "/api/platform/settings", { requireEventReview: true })).status, 403);
  assert.equal((await call(adminToken, "PATCH", "/api/platform/settings", { requireEventReview: true })).status, 200);

  // Creating straight as published is refused, publishing queues the review.
  const created = await call(org.token, "POST", "/api/events", { eventType: "CONFERENCE", title: `Direct ${ts}`, status: "PUBLISHED", visibility: "public", venue: "Hall A", city: "Pune", startDate: "2027-03-01", endDate: "2027-03-02" });
  assert.equal(created.status, 409);
  assert.equal(created.body.code, "EVENT_REVIEW_REQUIRED");
  const blocked = await call(org.token, "POST", `/api/events/${first}/publish`);
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.code, "EVENT_REVIEW_REQUIRED");
  assert.ok((await prisma.event.findUniqueOrThrow({ where: { id: first } })).reviewRequestedAt);

  // The queue is for super admins only.
  assert.equal((await call(org.token, "GET", "/api/platform/event-reviews")).status, 403);
  const queue = await call(adminToken, "GET", "/api/platform/event-reviews");
  assert.ok((queue.body.events ?? []).some((e) => e.id === first));

  // Rejecting needs a reason, clears the request and lets the organizer ask again.
  assert.equal((await call(adminToken, "POST", `/api/platform/event-reviews/${first}/reject`, { reason: "x" })).status, 400);
  assert.equal((await call(adminToken, "POST", `/api/platform/event-reviews/${first}/reject`, { reason: "Add the real venue address" })).status, 200);
  const rejected = await prisma.event.findUniqueOrThrow({ where: { id: first } });
  assert.equal(rejected.reviewRequestedAt, null);
  assert.equal(rejected.reviewRejectionReason, "Add the real venue address");
  assert.equal((await call(adminToken, "POST", `/api/platform/event-reviews/${first}/reject`, { reason: "Again please" })).status, 409);

  assert.equal((await call(org.token, "POST", `/api/events/${first}/publish`)).status, 409);
  assert.equal((await call(adminToken, "POST", `/api/platform/event-reviews/${first}/approve`)).status, 200);
  assert.equal((await call(adminToken, "POST", `/api/platform/event-reviews/${first}/approve`)).status, 409);

  // Approved: the organizer publishes as usual, and is trusted from now on.
  assert.equal((await call(org.token, "POST", `/api/events/${first}/publish`)).status, 200);
  assert.ok((await prisma.organizer.findUniqueOrThrow({ where: { id: org.organizerId } })).eventReviewTrustedAt);
  const second = await draft(org.token, "Review two");
  assert.equal((await call(org.token, "POST", `/api/events/${second}/publish`)).status, 200);
});
