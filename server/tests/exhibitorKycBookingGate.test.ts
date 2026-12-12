import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { ExhibitorKycStatus } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, applyAsExhibitor, approveParticipation, createStall, cleanupOrganizers, login } from "./helpers/entitlementFixtures";
import { selectStall, initiatePayment, mockComplete } from "./helpers/phase21bFixtures";
import { evaluateBookingEligibility } from "../src/lib/exhibitorBookingEligibility";
import { deleteStoredFile } from "../src/lib/storage";

/**
 * KYC booking gate: only exhibitors whose KYC is APPROVED (and that are not
 * suspended) may reserve a stall or start a payment. Unverified exhibitors can
 * still browse. Every "blocked" assertion here calls the HTTP API directly —
 * the same thing a malicious client skipping the UI would do.
 *
 * NOTE: testSetup.ts marks a business KYC-approved when it applies, so each
 * test below sets the status it needs explicitly.
 */

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const uploadedFileRefs: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  for (const ref of uploadedFileRefs) await deleteStoredFile(ref).catch(() => undefined);
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

async function setKyc(businessId: string, workflow: ExhibitorKycStatus, suspended = false) {
  await prisma.exhibitorBusiness.update({
    where: { id: businessId },
    data: {
      kycWorkflowStatus: workflow,
      kycStatus: workflow === "verified" ? "verified" : "pending",
      suspended,
      suspendedAt: suspended ? new Date() : null,
    },
  });
}

/** Organizer + exhibition + an APPROVED participation + one stall, ready for the exhibitor to reserve. */
async function setUp(label: string) {
  const { organizerId, token: organizerToken, firstExhibitionId } = await bootstrapOrganizer(baseUrl, label, ts);
  organizerIds.push(organizerId);
  const { token: exhibitorToken, participationId, userId } = await applyAsExhibitor(baseUrl, firstExhibitionId, `${label}-exh`, ts);
  const approve = await approveParticipation(baseUrl, organizerToken, firstExhibitionId, participationId);
  assert.equal(approve.status, 200, JSON.stringify(approve.body));
  const stall = await createStall(baseUrl, organizerToken, firstExhibitionId, 4000);
  assert.equal(stall.status, 201, JSON.stringify(stall.body));
  const participation = await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: participationId } });
  return {
    organizerToken,
    exhibitionId: firstExhibitionId,
    exhibitorToken,
    userId,
    participationId,
    businessId: participation.exhibitorBusinessId,
    stallId: stall.body.stall.id as string,
  };
}

async function assertNothingWasBooked(participationId: string, stallId: string, expectedParticipation: string, expectedStall: string) {
  const participation = await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: participationId } });
  assert.equal(participation.status, expectedParticipation, "a blocked attempt must not change the participation");
  const stall = await prisma.stall.findUniqueOrThrow({ where: { id: stallId } });
  assert.equal(stall.status, expectedStall, "a blocked attempt must not change the stall");
  assert.equal(await prisma.stallBooking.count({ where: { exhibitionExhibitorId: participationId } }), 0, "no StallBooking may exist");
}

// ---------------------------------------------------------------- pure rules

test("eligibility rule: only a verified, non-suspended business may book", () => {
  const cases: Array<[ExhibitorKycStatus, boolean, boolean, string?]> = [
    ["verified", false, true],
    ["pending", false, false, "KYC_NOT_SUBMITTED"],
    ["submitted", false, false, "KYC_UNDER_REVIEW"],
    ["under_review", false, false, "KYC_UNDER_REVIEW"],
    ["resubmission_required", false, false, "KYC_RESUBMISSION_REQUIRED"],
    ["verified", true, false, "BUSINESS_SUSPENDED"],
    ["pending", true, false, "BUSINESS_SUSPENDED"],
  ];
  for (const [status, suspended, eligible, code] of cases) {
    const result = evaluateBookingEligibility({ kycWorkflowStatus: status, suspended });
    assert.equal(result.eligible, eligible, `${status}${suspended ? " + suspended" : ""}`);
    if (!result.eligible) assert.equal(result.code, code);
  }
  const missing = evaluateBookingEligibility(null);
  assert.equal(missing.eligible, false);
});

// ------------------------------------------------- stall reservation bypasses

for (const status of ["pending", "submitted", "under_review", "resubmission_required"] as const) {
  test(`direct API: a ${status} exhibitor cannot reserve a stall`, async () => {
    const ctx = await setUp(`gate-res-${status}`);
    await setKyc(ctx.businessId, status);

    const res = await selectStall(baseUrl, ctx.exhibitorToken, ctx.participationId, ctx.stallId);
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.match(res.body.code, /^KYC_/);
    assert.equal(res.body.kycStatus, status);
    await assertNothingWasBooked(ctx.participationId, ctx.stallId, "approved", "available");

    const audit = await prisma.auditLog.findFirst({
      where: { action: "exhibitor.booking_blocked_kyc", entityId: ctx.businessId },
      orderBy: { createdAt: "desc" },
    });
    assert.ok(audit, "a blocked attempt must be audit-logged");
    assert.equal((audit.metadata as { attempted?: string }).attempted, "stall_reserve");
  });
}

test("direct API: a suspended exhibitor cannot reserve a stall, even with approved KYC", async () => {
  const ctx = await setUp("gate-res-suspended");
  await setKyc(ctx.businessId, "verified", true);
  const res = await selectStall(baseUrl, ctx.exhibitorToken, ctx.participationId, ctx.stallId);
  // The authorization layer already hides a suspended business's participations (404);
  // the eligibility rule (403 BUSINESS_SUSPENDED) is the second line of defence. Either
  // way the booking must be refused.
  assert.ok([403, 404].includes(res.status), JSON.stringify(res.body));
  await assertNothingWasBooked(ctx.participationId, ctx.stallId, "approved", "available");
});

test("direct API: an unknown stall id does not leak or bypass the gate for an unverified exhibitor", async () => {
  const ctx = await setUp("gate-res-nostall");
  await setKyc(ctx.businessId, "pending");
  const res = await selectStall(baseUrl, ctx.exhibitorToken, ctx.participationId, "00000000-0000-0000-0000-000000000000");
  assert.equal(res.status, 403, "the KYC gate must answer before any stall lookup");
});

// ------------------------------------------------------- payment bypasses

test("direct API: KYC revoked after reserving a stall — payment cannot be initiated", async () => {
  const ctx = await setUp("gate-pay-revoked");
  assert.equal((await selectStall(baseUrl, ctx.exhibitorToken, ctx.participationId, ctx.stallId)).status, 200);

  for (const status of ["pending", "submitted", "under_review", "resubmission_required"] as const) {
    await setKyc(ctx.businessId, status);
    const res = await initiatePayment(baseUrl, ctx.exhibitorToken, ctx.participationId);
    assert.equal(res.status, 403, `${status}: ${JSON.stringify(res.body)}`);
    assert.match(res.body.code, /^KYC_/);
  }
  await setKyc(ctx.businessId, "verified", true);
  const suspended = await initiatePayment(baseUrl, ctx.exhibitorToken, ctx.participationId);
  assert.ok([403, 404].includes(suspended.status), JSON.stringify(suspended.body));

  // Nothing was created: no booking, participation still stall_reserved, stall still held.
  await assertNothingWasBooked(ctx.participationId, ctx.stallId, "stall_reserved", "reserved");
  const audits = await prisma.auditLog.count({ where: { action: "exhibitor.booking_blocked_kyc", entityId: ctx.businessId } });
  assert.ok(audits >= 4, "every KYC-blocked payment attempt must be audit-logged");
});

test("direct API: crafted payment body (add-ons) cannot bypass the gate", async () => {
  const ctx = await setUp("gate-pay-addons");
  assert.equal((await selectStall(baseUrl, ctx.exhibitorToken, ctx.participationId, ctx.stallId)).status, 200);
  await setKyc(ctx.businessId, "pending");

  const pay = (body: unknown) => fetch(`${baseUrl}/api/exhibitor/participations/${ctx.participationId}/payment`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${ctx.exhibitorToken}` },
    body: JSON.stringify(body),
  });
  // A well-formed request is stopped by the KYC gate.
  assert.equal((await pay({ addOns: [] })).status, 403);
  assert.equal((await pay({})).status, 403);
  // Extra "I am verified" fields smuggled into the body are rejected outright and never trusted.
  const smuggled = await pay({ addOns: [], kycVerified: true, kycWorkflowStatus: "verified", force: true });
  assert.ok([400, 403].includes(smuggled.status), `smuggled body returned ${smuggled.status}`);
  await assertNothingWasBooked(ctx.participationId, ctx.stallId, "stall_reserved", "reserved");
});

test("direct API: client cannot self-approve KYC through the business or document endpoints", async () => {
  const ctx = await setUp("gate-selfapprove");
  await setKyc(ctx.businessId, "pending");

  const put = await fetch(`${baseUrl}/api/business`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${ctx.exhibitorToken}` },
    body: JSON.stringify({ companyName: "Sneaky Pvt Ltd", kycStatus: "verified", kycWorkflowStatus: "verified" }),
  });
  assert.ok([200, 400].includes(put.status), `PUT /api/business returned ${put.status}`);
  const after = await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { id: ctx.businessId } });
  assert.equal(after.kycWorkflowStatus, "pending", "business PUT must not be able to set KYC status");
  assert.equal(after.kycStatus, "pending");

  const res = await selectStall(baseUrl, ctx.exhibitorToken, ctx.participationId, ctx.stallId);
  assert.equal(res.status, 403, "still blocked after the self-approval attempt");
});

test("direct API: another exhibitor's token cannot book through an unverified business's participation", async () => {
  const victim = await setUp("gate-other-a");
  await setKyc(victim.businessId, "pending");
  const attacker = await applyAsExhibitor(baseUrl, victim.exhibitionId, "gate-other-b", ts);
  const attackerParticipation = await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: attacker.participationId } });
  await setKyc(attackerParticipation.exhibitorBusinessId, "verified");

  const res = await selectStall(baseUrl, attacker.token, victim.participationId, victim.stallId);
  assert.equal(res.status, 404, "ownership validation still hides other tenants' participations");
  await assertNothingWasBooked(victim.participationId, victim.stallId, "approved", "available");
});

// ------------------------------------------------------ still allowed / happy

test("unverified exhibitors can still browse: public stall availability, pricing and their own participations", async () => {
  const ctx = await setUp("gate-browse");
  await setKyc(ctx.businessId, "pending");

  const publicExhibition = await fetch(`${baseUrl}/api/public/exhibitions/${ctx.exhibitionId}`);
  assert.equal(publicExhibition.status, 200);
  const exhibition = (await publicExhibition.json()) as { exhibition: { stalls?: Array<{ id: string; price: unknown; status: string }> } };
  const stall = exhibition.exhibition.stalls?.find((item) => item.id === ctx.stallId);
  assert.ok(stall, "stall availability must stay visible");
  assert.ok(Number(stall.price) > 0, "stall pricing must stay visible");

  const mine = await fetch(`${baseUrl}/api/exhibitor/participations`, { headers: { Authorization: `Bearer ${ctx.exhibitorToken}` } });
  assert.equal(mine.status, 200);
  const floorPlans = await fetch(`${baseUrl}/api/exhibitor/participations/${ctx.participationId}/floor-plans`, { headers: { Authorization: `Bearer ${ctx.exhibitorToken}` } });
  assert.equal(floorPlans.status, 200, "viewing the floor plan must not be gated");
});

test("a verified exhibitor can reserve, pay and confirm; the same business is blocked once KYC is withdrawn", async () => {
  const ctx = await setUp("gate-happy");
  await setKyc(ctx.businessId, "verified");

  const reserve = await selectStall(baseUrl, ctx.exhibitorToken, ctx.participationId, ctx.stallId);
  assert.equal(reserve.status, 200, JSON.stringify(reserve.body));
  const pay = await initiatePayment(baseUrl, ctx.exhibitorToken, ctx.participationId);
  assert.equal(pay.status, 201, JSON.stringify(pay.body));
  const done = await mockComplete(baseUrl, ctx.exhibitorToken, pay.body.payment.id, "success");
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal((await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: ctx.participationId } })).status, "confirmed");

  // An already-confirmed participation only replays its final state; no new money movement.
  await setKyc(ctx.businessId, "resubmission_required");
  const replay = await initiatePayment(baseUrl, ctx.exhibitorToken, ctx.participationId);
  assert.equal(replay.status, 200, JSON.stringify(replay.body));
  assert.equal(replay.body.alreadyPaid, true);
  assert.equal(await prisma.stallBooking.count({ where: { exhibitionExhibitorId: ctx.participationId } }), 1);
});

test("approval unlocks booking: a blocked exhibitor can reserve once the status becomes verified", async () => {
  const ctx = await setUp("gate-unlock");
  await setKyc(ctx.businessId, "under_review");
  assert.equal((await selectStall(baseUrl, ctx.exhibitorToken, ctx.participationId, ctx.stallId)).status, 403);
  await setKyc(ctx.businessId, "verified");
  const res = await selectStall(baseUrl, ctx.exhibitorToken, ctx.participationId, ctx.stallId);
  assert.equal(res.status, 200, JSON.stringify(res.body));
});

// ---------------------------- real workflow: submit -> Super Admin approves

test("end to end: KYC approved through the real review workflow is what unlocks booking", async () => {
  const ctx = await setUp("gate-e2e");
  await setKyc(ctx.businessId, "pending");
  assert.equal((await selectStall(baseUrl, ctx.exhibitorToken, ctx.participationId, ctx.stallId)).status, 403);

  const upload = async (category: string, name: string) => {
    const form = new FormData();
    form.append("file", new Blob(["%PDF-1.7\nKYC gate e2e"], { type: "application/pdf" }), name);
    form.append("name", name);
    form.append("category", category);
    const response = await fetch(`${baseUrl}/api/documents`, { method: "POST", headers: { Authorization: `Bearer ${ctx.exhibitorToken}` }, body: form });
    assert.equal(response.status, 201, await response.clone().text());
    const body = (await response.json()) as { document: { id: string } };
    const row = await prisma.document.findUniqueOrThrow({ where: { id: body.document.id } });
    uploadedFileRefs.push(row.fileUrl);
    return body.document.id;
  };
  // GST deliberately omitted: it is optional.
  const panId = await upload("pan_card", "pan.pdf");
  const registrationId = await upload("business_registration", "registration.pdf");

  // Submitting needs the PAN and registration number the documents are checked against.
  const noNumbers = await fetch(`${baseUrl}/api/documents/kyc/submit`, { method: "POST", headers: { Authorization: `Bearer ${ctx.exhibitorToken}`, "Content-Type": "application/json" }, body: "{}" });
  assert.equal(noNumbers.status, 400, await noNumbers.clone().text());
  assert.match((await noNumbers.json()).error, /PAN and business registration number/);
  await prisma.exhibitorBusiness.update({ where: { id: ctx.businessId }, data: { pan: "ABCDE1234F", registrationNumber: "U74999DL2020PTC123456" } });

  const submit = await fetch(`${baseUrl}/api/documents/kyc/submit`, { method: "POST", headers: { Authorization: `Bearer ${ctx.exhibitorToken}`, "Content-Type": "application/json" }, body: "{}" });
  assert.equal(submit.status, 200, await submit.clone().text());
  assert.equal((await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { id: ctx.businessId } })).kycWorkflowStatus, "submitted");
  assert.equal((await selectStall(baseUrl, ctx.exhibitorToken, ctx.participationId, ctx.stallId)).status, 403, "submitted is not approved");

  const adminToken = await login(baseUrl, "platform.admin@eventpass.test");
  const adminHeaders = { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" };
  const start = await fetch(`${baseUrl}/api/platform/exhibitors/${ctx.businessId}/kyc/start-review`, { method: "POST", headers: adminHeaders });
  assert.equal(start.status, 200, await start.clone().text());
  assert.equal((await selectStall(baseUrl, ctx.exhibitorToken, ctx.participationId, ctx.stallId)).status, 403, "under review is not approved");

  for (const id of [panId, registrationId]) {
    const decision = await fetch(`${baseUrl}/api/platform/exhibitors/${ctx.businessId}/kyc-documents/${id}/review`, { method: "PATCH", headers: adminHeaders, body: JSON.stringify({ decision: "approve" }) });
    assert.equal(decision.status, 200, await decision.clone().text());
  }
  assert.equal((await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { id: ctx.businessId } })).kycWorkflowStatus, "verified");

  const reserve = await selectStall(baseUrl, ctx.exhibitorToken, ctx.participationId, ctx.stallId);
  assert.equal(reserve.status, 200, JSON.stringify(reserve.body));
});
