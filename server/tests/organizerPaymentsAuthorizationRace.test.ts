import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import {
  bootstrapOrganizer,
  createExhibition,
  cleanupOrganizers,
  setSubscription,
  applyAsExhibitor,
  approveParticipation,
  createStall,
} from "./helpers/entitlementFixtures";
import { signupUser, selectStall, initiatePayment } from "./helpers/phase21bFixtures";
import { holdOrganizerMembershipChange, waitForBlockedOrganizerAccess } from "./helpers/organizerLockRace";
import { createExhibitionTicketOrder, deleteExhibitionTicketOrders } from "./helpers/exhibitionTicketOrder";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const visitorUserIds: string[] = [];
const paymentIds: string[] = [];
const orderIds: string[] = [];

before(async () => {
  process.env.NODE_ENV = "test";
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await deleteExhibitionTicketOrders(orderIds);
    if (paymentIds.length) {
      await prisma.refund.deleteMany({ where: { paymentId: { in: paymentIds } } });
      await prisma.auditLog.deleteMany({ where: { entityType: "Payment", entityId: { in: paymentIds } } });
      await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
    }
    if (visitorUserIds.length) await prisma.user.deleteMany({ where: { id: { in: visitorUserIds } } });
    await cleanupOrganizers(organizerIds);
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

async function createVisitorPaymentFixture(label: string) {
  const owner = await bootstrapOrganizer(baseUrl, "organizer-payment-race-owner-" + label, ts + organizerIds.length);
  const finance = await bootstrapOrganizer(baseUrl, "organizer-payment-race-finance-" + label, ts + organizerIds.length + 100);
  organizerIds.push(owner.organizerId, finance.organizerId);
  await setSubscription(owner.organizerId, "enterprise", "active");
  const membership = await prisma.organizerMembership.create({
    data: { organizerId: owner.organizerId, userId: finance.userId, role: "finance", status: "active" },
  });

  const created = await createExhibition(baseUrl, owner.token, "Organizer Payment Race " + label, {
    status: "live",
    visibility: "public",
    startDate: "2030-02-01",
    endDate: "2030-02-02",
    venue: "Organizer Payment Race Venue",
    city: "Ahmedabad",
    ticketTypes: [{ name: "Free Race Ticket", price: 0, quantity: 10, taxPercent: 0, visible: true }],
    stalls: [],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const exhibitionId = created.body.exhibition.id as string;
  const ticketTypeId = created.body.exhibition.ticketTypes[0].id as string;
  const email = "organizer-payment-race-" + label + "-" + ts + "@example.com";
  const visitor = await signupUser(baseUrl, email, "Organizer Payment Race Visitor", "visitor");
  visitorUserIds.push(visitor.userId);

  const { order, payment: bookedPayment } = await createExhibitionTicketOrder({
    buyerUserId: visitor.userId,
    exhibitionId,
    ticketTypeId,
    attendeeName: "Organizer Payment Race Visitor",
    attendeeEmail: email,
    quantity: 1,
  });
  orderIds.push(order.id);
  const paymentId = bookedPayment.id;

  // Control: before any membership change, finance staff do see this order's payment.
  const visible = await fetch(baseUrl + "/api/organizer/payments?exhibitionId=" + exhibitionId, {
    headers: { Authorization: "Bearer " + finance.token },
  });
  assert.equal(visible.status, 200);
  const visibleBody = await visible.json() as { eventTicketOrders: Array<{ paymentId: string }> };
  assert.ok(visibleBody.eventTicketOrders.some((o) => o.paymentId === paymentId), "the fixture order must be visible before the race");
  return { owner, finance, membership, exhibitionId, paymentId };
}

async function createStallPaymentFixture(label: string) {
  const owner = await bootstrapOrganizer(baseUrl, "organizer-payment-mutation-owner-" + label, ts + organizerIds.length + 200);
  const admin = await bootstrapOrganizer(baseUrl, "organizer-payment-mutation-admin-" + label, ts + organizerIds.length + 300);
  organizerIds.push(owner.organizerId, admin.organizerId);
  const membership = await prisma.organizerMembership.create({
    data: { organizerId: owner.organizerId, userId: admin.userId, role: "admin", status: "active" },
  });

  const exhibitor = await applyAsExhibitor(
    baseUrl,
    owner.firstExhibitionId,
    "organizer-payment-race-exhibitor-" + label,
    ts + organizerIds.length,
  );
  await approveParticipation(baseUrl, owner.token, owner.firstExhibitionId, exhibitor.participationId);
  const stall = await createStall(baseUrl, owner.token, owner.firstExhibitionId, 2500);
  const selected = await selectStall(baseUrl, exhibitor.token, exhibitor.participationId, stall.body.stall.id);
  assert.equal(selected.status, 200, JSON.stringify(selected.body));
  const initiated = await initiatePayment(baseUrl, exhibitor.token, exhibitor.participationId);
  assert.equal(initiated.status, 201, JSON.stringify(initiated.body));
  const paymentId = initiated.body.payment.id as string;
  paymentIds.push(paymentId);
  return { owner, admin, membership, paymentId, stallId: stall.body.stall.id };
}

async function createProcessingRefund(fixture: Awaited<ReturnType<typeof createStallPaymentFixture>>, label: string) {
  await prisma.payment.update({
    where: { id: fixture.paymentId },
    data: { status: "paid", providerPaymentId: "mock-captured-" + label + "-" + ts },
  });
  await prisma.stallBooking.update({
    where: { paymentId: fixture.paymentId },
    data: { paymentStatus: "paid" },
  });
  return prisma.refund.create({
    data: {
      paymentId: fixture.paymentId,
      amount: 2500,
      status: "PROCESSING",
      reason: "CUSTOMER_REQUEST",
      idempotencyKey: "mock-finalize-" + label + "-" + ts,
      provider: "mock",
      requestedByUserId: fixture.admin.userId,
    },
  });
}

async function assertMockRefundFinalizationDeniedAfterRevocation(outcome: "success" | "failure", label: string) {
  const fixture = await createStallPaymentFixture("mock-finalize-" + label);
  const refund = await createProcessingRefund(fixture, label);
  const held = await holdOrganizerMembershipChange(fixture.owner.organizerId, fixture.membership.id, "revoke");
  const responsePromise = fetch(
    baseUrl + "/api/organizer/payments/" + fixture.paymentId + "/refunds/" + refund.id + "/mock-complete",
    {
      method: "POST",
      headers: { Authorization: "Bearer " + fixture.admin.token, "Content-Type": "application/json" },
      body: JSON.stringify({ outcome }),
    },
  );
  try {
    await waitForBlockedOrganizerAccess(held.blockerPid, 3_000);
  } finally {
    held.release();
    await held.transaction;
  }

  const response = await responsePromise;
  assert.equal(response.status, 404);
  const persistedRefund = await prisma.refund.findUniqueOrThrow({ where: { id: refund.id } });
  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: fixture.paymentId } });
  const booking = await prisma.stallBooking.findFirstOrThrow({ where: { paymentId: fixture.paymentId } });
  assert.equal(persistedRefund.status, "PROCESSING");
  assert.equal(payment.status, "paid");
  assert.equal(Number(payment.refundedAmount), 0);
  assert.equal(booking.paymentStatus, "paid");
  assert.equal(await prisma.auditLog.count({
    where: {
      entityType: "Payment",
      entityId: fixture.paymentId,
      action: { in: ["refund.succeeded", "refund.failed"] },
    },
  }), 0);
}

test("payment list revalidates payment:view after an organizer role downgrade", async () => {
  const fixture = await createVisitorPaymentFixture("list-downgrade");
  const held = await holdOrganizerMembershipChange(fixture.owner.organizerId, fixture.membership.id, "downgrade");
  const responsePromise = fetch(baseUrl + "/api/organizer/payments?exhibitionId=" + fixture.exhibitionId, {
    headers: { Authorization: "Bearer " + fixture.finance.token },
  });
  try {
    await waitForBlockedOrganizerAccess(held.blockerPid);
  } finally {
    held.release();
    await held.transaction;
  }

  const response = await responsePromise;
  assert.equal(response.status, 200);
  const body = await response.json() as {
    bookings: Array<{ paymentId: string | null }>;
    ticketBookings: Array<{ paymentId: string | null }>;
    eventTicketOrders: Array<{ paymentId: string }>;
  };
  assert.equal(body.bookings.some((booking) => booking.paymentId === fixture.paymentId), false);
  assert.equal(body.ticketBookings.some((booking) => booking.paymentId === fixture.paymentId), false);
  assert.equal(body.eventTicketOrders.some((order) => order.paymentId === fixture.paymentId), false);
});

test("payment detail and refund history independently revalidate payment:view after membership revocation", async () => {
  const fixture = await createVisitorPaymentFixture("detail-revocation");

  const detailHeld = await holdOrganizerMembershipChange(fixture.owner.organizerId, fixture.membership.id, "revoke");
  const detailPromise = fetch(baseUrl + "/api/organizer/payments/" + fixture.paymentId, {
    headers: { Authorization: "Bearer " + fixture.finance.token },
  });
  try {
    // Each request is observed independently. The API's Prisma pool may queue
    // the second HTTP request before it reaches PostgreSQL, so requiring two
    // simultaneous pg_stat_activity waiters is not a valid concurrency premise.
    await waitForBlockedOrganizerAccess(detailHeld.blockerPid, 3_000);
  } finally {
    detailHeld.release();
    await detailHeld.transaction;
  }
  const detail = await detailPromise;
  assert.equal(detail.status, 404);

  // Restore the same finance membership to exercise the refund-history route
  // against a fresh revocation/lock race, rather than assuming two API requests
  // hold two PostgreSQL connections at the same instant.
  const refundsMembership = await prisma.organizerMembership.create({
    data: {
      organizerId: fixture.owner.organizerId,
      userId: fixture.finance.userId,
      role: "finance",
      status: "active",
    },
  });
  const refundsHeld = await holdOrganizerMembershipChange(fixture.owner.organizerId, refundsMembership.id, "revoke");
  const refundsPromise = fetch(baseUrl + "/api/organizer/payments/" + fixture.paymentId + "/refunds", {
    headers: { Authorization: "Bearer " + fixture.finance.token },
  });
  try {
    await waitForBlockedOrganizerAccess(refundsHeld.blockerPid, 3_000);
  } finally {
    refundsHeld.release();
    await refundsHeld.transaction;
  }
  const refunds = await refundsPromise;
  assert.equal(refunds.status, 404);
});

test("manual payment status mutation is denied after payment:manage is revoked while waiting for the organizer lock", async () => {
  const fixture = await createStallPaymentFixture("manual-downgrade");
  const held = await holdOrganizerMembershipChange(fixture.owner.organizerId, fixture.membership.id, "downgrade");
  const responsePromise = fetch(baseUrl + "/api/organizer/payments/" + fixture.paymentId, {
    method: "PATCH",
    headers: { Authorization: "Bearer " + fixture.admin.token, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "paid", gateway: "manual", gatewayRefId: "race-manual-" + ts }),
  });
  try {
    await waitForBlockedOrganizerAccess(held.blockerPid);
  } finally {
    held.release();
    await held.transaction;
  }

  const response = await responsePromise;
  assert.equal(response.status, 404);
  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: fixture.paymentId } });
  const booking = await prisma.stallBooking.findFirstOrThrow({ where: { paymentId: fixture.paymentId } });
  assert.equal(payment.status, "created");
  assert.equal(booking.paymentStatus, "created");
  assert.equal(await prisma.auditLog.count({
    where: { entityType: "Payment", entityId: fixture.paymentId, action: "payment.status.manually_updated" },
  }), 0);
});

test("mock refund success finalization is denied after payment:manage membership is revoked", async () => {
  await assertMockRefundFinalizationDeniedAfterRevocation("success", "success");
});

test("mock refund failure finalization is denied after payment:manage membership is revoked", async () => {
  await assertMockRefundFinalizationDeniedAfterRevocation("failure", "failure");
});

test("refund reservation is denied after payment:manage membership is revoked while waiting for the organizer lock", async () => {
  const fixture = await createStallPaymentFixture("refund-revocation");
  await prisma.payment.update({
    where: { id: fixture.paymentId },
    data: { status: "paid", providerPaymentId: "race-captured-" + ts },
  });
  await prisma.stallBooking.update({ where: { paymentId: fixture.paymentId }, data: { paymentStatus: "paid" } });

  const held = await holdOrganizerMembershipChange(fixture.owner.organizerId, fixture.membership.id, "revoke");
  const responsePromise = fetch(baseUrl + "/api/organizer/payments/" + fixture.paymentId + "/refund", {
    method: "POST",
    headers: { Authorization: "Bearer " + fixture.admin.token, "Content-Type": "application/json" },
    body: JSON.stringify({ reason: "CUSTOMER_REQUEST", idempotencyKey: "race-refund-" + ts }),
  });
  try {
    await waitForBlockedOrganizerAccess(held.blockerPid);
  } finally {
    held.release();
    await held.transaction;
  }

  const response = await responsePromise;
  assert.equal(response.status, 404);
  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: fixture.paymentId } });
  assert.equal(payment.status, "paid");
  assert.equal(Number(payment.refundedAmount), 0);
  assert.equal(await prisma.refund.count({ where: { paymentId: fixture.paymentId } }), 0);
});
