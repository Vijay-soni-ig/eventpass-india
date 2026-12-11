import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, applyAsExhibitor, cleanupOrganizers, cleanupOrphanFreePayments } from "./helpers/entitlementFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const cleanup: { bookings: string[]; payments: string[]; participations: string[] } = { bookings: [], payments: [], participations: [] };

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await prisma.stallBooking.deleteMany({ where: { id: { in: cleanup.bookings } } });
  await prisma.payment.deleteMany({ where: { id: { in: cleanup.payments } } });
  await prisma.eventExhibitorParticipation.deleteMany({ where: { id: { in: cleanup.participations } } });
  await cleanupOrganizers(organizerIds);
  await cleanupOrphanFreePayments();
  await stop();
  await prisma.$disconnect();
});

test("platform exhibitor totals count standalone events and take refunds off what they paid", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "platform-exhibitor-totals", ts);
  organizerIds.push(owner.organizerId);
  const exhibitor = await applyAsExhibitor(baseUrl, owner.firstExhibitionId, "platform-exhibitor-totals-x", ts);
  const participation = await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: exhibitor.participationId } });
  const businessId = participation.exhibitorBusinessId;

  // A standalone event they also applied to.
  const created = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${owner.token}` },
    body: JSON.stringify({ title: `Exhibitor Totals Conference ${ts}`, eventType: "CONFERENCE", status: "DRAFT" }),
  }).then((r) => r.json());
  const eventId = (created.event?.id ?? created.id) as string;
  const eventParticipation = await prisma.eventExhibitorParticipation.create({ data: { eventId, exhibitorBusinessId: businessId } });
  cleanup.participations.push(eventParticipation.id);

  // ₹1,000 paid for a stall, ₹300 refunded.
  const stall = await prisma.stall.create({ data: { exhibitionId: owner.firstExhibitionId, code: `T-${ts}`, price: 1000 } });
  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });
  const payment = await prisma.payment.create({
    data: { amount: 1000, baseAmount: 1000, organizerAmount: 1000, refundedAmount: 300, currency: "INR", provider: "test", status: "partially_refunded", pricingVersionId: pricingVersion.id },
  });
  cleanup.payments.push(payment.id);
  const booking = await prisma.stallBooking.create({
    data: { stallId: stall.id, exhibitionId: owner.firstExhibitionId, exhibitionExhibitorId: participation.id, amountPaid: 1000, paymentStatus: "partially_refunded", paymentId: payment.id },
  });
  cleanup.bookings.push(booking.id);

  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "platform.admin@eventpass.test", password: "DevPassword123!" }),
  }).then((r) => r.json());
  const get = async (path: string) => {
    const res = await fetch(`${baseUrl}${path}`, { headers: { Authorization: `Bearer ${login.token}` } });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    return body;
  };

  const business = await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { id: businessId } });
  const list = await get(`/api/platform/exhibitors?search=${encodeURIComponent(business.companyName ?? "")}`);
  const row = list.exhibitors.find((e: { id: string }) => e.id === businessId);
  assert.ok(row, "listed");
  assert.equal(row.participationsCount, 2, "the exhibition and the standalone event");
  assert.equal(row.totalPaid, 700, "₹1,000 paid − ₹300 refunded (it used to drop partly refunded payments)");

  const detail = await get(`/api/platform/exhibitors/${businessId}`);
  assert.equal(detail.exhibitor._count.participations, 2);
});
