import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, createStall } from "./helpers/entitlementFixtures";

// Organizer staff who can view payments must not receive an exhibitor's bank, tax or address details,
// nor the payment's internal metadata.
let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const userIds: string[] = [];
const paymentIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await prisma.stallBooking.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
    await prisma.exhibitorBusiness.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("exhibitor privacy cleanup failed", error);
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

test("the organizer payment list names the exhibitor but never returns bank, tax or address details", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "exhpriv", ts);
  organizerIds.push(organizer.organizerId);
  const exhibitorUser = await prisma.user.create({ data: { email: `exhpriv-ex-${ts}@example.com`, passwordHash: "x", fullName: "Exhibitor Owner" } });
  userIds.push(exhibitorUser.id);
  const business = await prisma.exhibitorBusiness.create({
    data: {
      ownerId: exhibitorUser.id, companyName: `Privacy Co ${ts}`, gst: "27AAAAA0000A1Z5", pan: "AAAAA0000A",
      address: "1 Secret Street", bankAccountName: "Privacy Co", bankAccountNumber: "123456789012", bankIfsc: "HDFC0001234", registrationNumber: "U12345MH2020PTC000001",
    },
  });
  const exhibitionId = organizer.firstExhibitionId;
  const participation = await prisma.exhibitionExhibitor.create({ data: { exhibitionId, exhibitorBusinessId: business.id, status: "confirmed" } });
  const stall = await createStall(baseUrl, organizer.token, exhibitionId, 2500);
  assert.equal(stall.status, 201, JSON.stringify(stall.body));
  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });
  const payment = await prisma.payment.create({
    data: { amount: 2500, baseAmount: 2500, organizerAmount: 2500, currency: "INR", provider: "mock", status: "paid", pricingVersionId: pricingVersion.id, metadata: { internalFlag: `secret-${ts}` } },
  });
  paymentIds.push(payment.id);
  await prisma.stallBooking.create({
    data: { stallId: stall.body.stall?.id ?? stall.body.id, exhibitionId, exhibitionExhibitorId: participation.id, amountPaid: 2500, paymentStatus: "paid", paymentId: payment.id },
  });

  const res = await fetch(`${baseUrl}/api/organizer/payments`, { headers: { Authorization: `Bearer ${organizer.token}` } });
  const text = await res.text();
  assert.equal(res.status, 200, text);
  const body = JSON.parse(text) as { bookings: Array<{ paymentId: string; exhibitionExhibitor: { business: { companyName: string } } }> };
  const row = body.bookings.find((b) => b.paymentId === payment.id);
  assert.ok(row, "the stall payment is listed");
  assert.equal(row.exhibitionExhibitor.business.companyName, `Privacy Co ${ts}`, "the organizer still sees who paid");
  for (const secret of ["123456789012", "HDFC0001234", "27AAAAA0000A1Z5", "AAAAA0000A", "1 Secret Street", "U12345MH2020PTC000001", `secret-${ts}`]) {
    assert.ok(!text.includes(secret), `${secret} must not be returned`);
  }
});

test("public discovery and recommendations do not return the organizer's internal user id", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "ownerid", ts);
  organizerIds.push(organizer.organizerId);
  const exhibitionId = organizer.firstExhibitionId;
  const future = new Date(Date.now() + 10 * 86400000);
  await prisma.exhibition.update({ where: { id: exhibitionId }, data: { status: "live", visibility: "public", startDate: future, endDate: new Date(future.getTime() + 86400000), city: "Pune", venue: "Hall" } });
  const linked = await prisma.event.findFirstOrThrow({ where: { exhibition: { is: { id: exhibitionId } } }, select: { id: true } });
  await prisma.event.update({ where: { id: linked.id }, data: { status: "PUBLISHED", visibility: "public", startDate: future, endDate: new Date(future.getTime() + 86400000), city: "Pune", venue: "Hall" } });

  const discover = await fetch(`${baseUrl}/api/public/discover?type=events&limit=50`);
  const discoverText = await discover.text();
  assert.equal(discover.status, 200, discoverText);
  assert.ok((JSON.parse(discoverText).items as Array<{ eventId: string }>).some((item) => item.eventId === linked.id), "the event is in the public list");
  assert.ok(!discoverText.includes(organizer.userId), "discover must not carry the organizer's user id");

  const recs = await fetch(`${baseUrl}/api/personalization/recommendations?limit=12`);
  const recsText = await recs.text();
  assert.equal(recs.status, 200, recsText);
  assert.ok(!recsText.includes(organizer.userId), "recommendations must not carry the organizer's user id");
});
