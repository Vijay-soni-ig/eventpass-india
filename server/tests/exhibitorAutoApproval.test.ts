import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, applyAsExhibitor, createExhibition, setSubscription, cleanupOrganizers } from "./helpers/entitlementFixtures";

// Optional organizer setting: approve KYC-verified exhibitors automatically when they apply. Off by default.
// The test harness marks a business KYC-verified AFTER its first application, so each exhibitor first applies to a
// throwaway exhibition (flag off) to become verified, then applies to the exhibition under test.

let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

const json = { "Content-Type": "application/json" };

async function setAutoApproval(token: string, exhibitionId: string, enabled: boolean) {
  const res = await fetch(`${baseUrl}/api/exhibitions/${exhibitionId}/exhibitor-auto-approval`, {
    method: "PATCH",
    headers: { ...json, Authorization: `Bearer ${token}` },
    body: JSON.stringify({ enabled }),
  });
  return { status: res.status, body: await res.json() };
}

async function applyTo(token: string, exhibitionId: string, extraHeaders: Record<string, string> = {}) {
  const res = await fetch(`${baseUrl}/api/exhibitor/participations`, {
    method: "POST",
    headers: { ...json, Authorization: `Bearer ${token}`, ...extraHeaders },
    body: JSON.stringify({ exhibitionId }),
  });
  return { status: res.status, body: await res.json() };
}

async function verifiedExhibitor(organizerToken: string, warmupExhibitionId: string, label: string, ts: number) {
  return applyAsExhibitor(baseUrl, warmupExhibitionId, label, ts);
}

test("off by default: a verified exhibitor's application waits for the organizer", async () => {
  const ts = Date.now();
  const org = await bootstrapOrganizer(baseUrl, "autoappr-off", ts);
  organizerIds.push(org.organizerId);
  await setSubscription(org.organizerId, "enterprise", "active");
  const exhibitor = await verifiedExhibitor(org.token, org.firstExhibitionId, "autoappr-off-ex", ts);
  const second = await createExhibition(baseUrl, org.token, `Auto approval off ${ts}`);
  const applied = await applyTo(exhibitor.token, second.body.exhibition.id);
  assert.equal(applied.status, 201, JSON.stringify(applied.body));
  assert.equal(applied.body.participation.status, "applied");
  assert.equal(applied.body.autoApproved, false);
});

test("on: a KYC-verified exhibitor is approved at once, with a notification and an audit entry", async () => {
  const ts = Date.now();
  const org = await bootstrapOrganizer(baseUrl, "autoappr-on", ts);
  organizerIds.push(org.organizerId);
  await setSubscription(org.organizerId, "enterprise", "active");
  const exhibitor = await verifiedExhibitor(org.token, org.firstExhibitionId, "autoappr-on-ex", ts);
  const second = await createExhibition(baseUrl, org.token, `Auto approval on ${ts}`);
  const exhibitionId = second.body.exhibition.id as string;
  assert.equal((await setAutoApproval(org.token, exhibitionId, true)).body.exhibition.autoApproveVerifiedExhibitors, true);

  const applied = await applyTo(exhibitor.token, exhibitionId);
  assert.equal(applied.status, 201, JSON.stringify(applied.body));
  assert.equal(applied.body.participation.status, "approved");
  assert.equal(applied.body.autoApproved, true);
  const stored = await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: applied.body.participation.id } });
  assert.equal(stored.status, "approved");
  const audit = await prisma.auditLog.count({ where: { action: "exhibitor_application.auto_approved", entityId: stored.id } });
  assert.equal(audit, 1);
  const intents = await prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM notification_intents WHERE idempotency_key = ${`exhibitor-application:${stored.id}:reviewed:approved:v1`}`;
  assert.equal(intents.length, 1);

  // The organizer's manual review can no longer act on it: it is not waiting any more.
  const review = await fetch(`${baseUrl}/api/exhibitions/${exhibitionId}/exhibitors/${stored.id}`, {
    method: "PATCH", headers: { ...json, Authorization: `Bearer ${org.token}` }, body: JSON.stringify({ status: "rejected" }),
  });
  assert.equal(review.status, 400);
});

test("on: an unverified exhibitor still waits for the organizer", async () => {
  const ts = Date.now();
  const org = await bootstrapOrganizer(baseUrl, "autoappr-kyc", ts);
  organizerIds.push(org.organizerId);
  await setSubscription(org.organizerId, "enterprise", "active");
  const exhibitor = await verifiedExhibitor(org.token, org.firstExhibitionId, "autoappr-kyc-ex", ts);
  const second = await createExhibition(baseUrl, org.token, `Auto approval kyc ${ts}`);
  const exhibitionId = second.body.exhibition.id as string;
  await setAutoApproval(org.token, exhibitionId, true);
  const business = await prisma.exhibitorBusiness.findFirstOrThrow({ where: { memberships: { some: { userId: exhibitor.userId } } } });
  await prisma.exhibitorBusiness.update({ where: { id: business.id }, data: { kycWorkflowStatus: "under_review" } });

  const applied = await applyTo(exhibitor.token, exhibitionId, { "X-Test-Keep-Kyc-Unverified": "1" });
  assert.equal(applied.status, 201, JSON.stringify(applied.body));
  assert.equal(applied.body.participation.status, "applied");
  assert.equal(applied.body.autoApproved, false);
});

test("only the owning organizer can change the setting, and the value must be a boolean", async () => {
  const ts = Date.now();
  const orgA = await bootstrapOrganizer(baseUrl, "autoappr-a", ts);
  const orgB = await bootstrapOrganizer(baseUrl, "autoappr-b", ts);
  organizerIds.push(orgA.organizerId, orgB.organizerId);

  const foreign = await setAutoApproval(orgB.token, orgA.firstExhibitionId, true);
  assert.equal(foreign.status, 404);
  const stored = await prisma.exhibition.findUniqueOrThrow({ where: { id: orgA.firstExhibitionId }, select: { autoApproveVerifiedExhibitors: true } });
  assert.equal(stored.autoApproveVerifiedExhibitors, false);

  const bad = await fetch(`${baseUrl}/api/exhibitions/${orgA.firstExhibitionId}/exhibitor-auto-approval`, {
    method: "PATCH", headers: { ...json, Authorization: `Bearer ${orgA.token}` }, body: JSON.stringify({ enabled: "yes" }),
  });
  assert.equal(bad.status, 400);
  const anon = await fetch(`${baseUrl}/api/exhibitions/${orgA.firstExhibitionId}/exhibitor-auto-approval`, { method: "PATCH", headers: json, body: JSON.stringify({ enabled: true }) });
  assert.equal(anon.status, 401);
});

test("on: at the plan's exhibitor limit the application stays waiting instead of failing", async () => {
  const ts = Date.now();
  const org = await bootstrapOrganizer(baseUrl, "autoappr-limit", ts);
  const other = await bootstrapOrganizer(baseUrl, "autoappr-limit-warm", ts);
  organizerIds.push(org.organizerId, other.organizerId);
  // Free plan: 20 approved exhibitors already (filled directly, as entitlementExhibitor.test does).
  for (let i = 0; i < 20; i++) {
    const owner = await prisma.user.create({ data: { email: `autoappr-bulk-${ts}-${i}@example.com`, passwordHash: "unused", fullName: `Bulk ${i}`, userType: "exhibitor" } });
    const business = await prisma.exhibitorBusiness.create({ data: { ownerId: owner.id, companyName: `Bulk Exhibitor ${ts}-${i}` } });
    await prisma.exhibitionExhibitor.create({ data: { exhibitionId: org.firstExhibitionId, exhibitorBusinessId: business.id, status: "approved" } });
  }
  await setAutoApproval(org.token, org.firstExhibitionId, true);
  const exhibitor = await verifiedExhibitor(other.token, other.firstExhibitionId, "autoappr-limit-ex", ts);

  const applied = await applyTo(exhibitor.token, org.firstExhibitionId);
  assert.equal(applied.status, 201, JSON.stringify(applied.body));
  assert.equal(applied.body.participation.status, "applied");
  assert.equal(applied.body.autoApproved, false);
});

test("on: an exhibitor the organizer cancelled and who applies again waits for the organizer", async () => {
  const ts = Date.now();
  const org = await bootstrapOrganizer(baseUrl, "autoappr-again", ts);
  organizerIds.push(org.organizerId);
  await setSubscription(org.organizerId, "enterprise", "active");
  const exhibitor = await verifiedExhibitor(org.token, org.firstExhibitionId, "autoappr-again-ex", ts);
  const second = await createExhibition(baseUrl, org.token, `Auto approval again ${ts}`);
  const exhibitionId = second.body.exhibition.id as string;
  await setAutoApproval(org.token, exhibitionId, true);
  const first = await applyTo(exhibitor.token, exhibitionId);
  assert.equal(first.body.autoApproved, true);
  await prisma.exhibitionExhibitor.update({ where: { id: first.body.participation.id }, data: { status: "cancelled" } });
  const again = await applyTo(exhibitor.token, exhibitionId);
  assert.equal(again.status, 201, JSON.stringify(again.body));
  assert.equal(again.body.autoApproved, false);
  assert.equal(again.body.participation.status, "applied");
});
