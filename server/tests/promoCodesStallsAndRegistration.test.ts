import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { applyAsExhibitor, approveParticipation, bootstrapOrganizer, cleanupOrganizers, createStall } from "./helpers/entitlementFixtures";

// Promo codes beyond the visitor ticket checkout: exhibitor stall bookings and
// registration tickets (the reservation -> order path). Active pricing version
// in tests: no platform fee, 2.36% processing fee absorbed by the organizer.

const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const eventIds: string[] = [];
const userIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    const promoIds = (await prisma.eventPromoCode.findMany({ where: { eventId: { in: eventIds } }, select: { id: true } })).map((p) => p.id);
    await prisma.stallBooking.updateMany({ where: { promoCodeId: { in: promoIds } }, data: { promoCodeId: null } });
    const orders = await prisma.eventTicketOrder.findMany({ where: { eventId: { in: eventIds } }, select: { paymentId: true } });
    await prisma.eventTicket.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketOrder.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketReservation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.paymentEvent.deleteMany({ where: { paymentId: { in: orders.map((o) => o.paymentId) } } });
    await prisma.payment.deleteMany({ where: { id: { in: orders.map((o) => o.paymentId) } } });
    await prisma.eventPromoCode.deleteMany({ where: { id: { in: promoIds } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("promo stalls/registration cleanup failed", error);
  } finally {
    await stop();
  }
});

const auth = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}` });

async function newCode(token: string, eventId: string, code: string, extra: Record<string, unknown>) {
  const res = await fetch(`${baseUrl}/api/organizer/event-promo-codes`, {
    method: "POST",
    headers: auth(token),
    body: JSON.stringify({ eventId, code, discountType: "PERCENT", discountValue: 25, ...extra }),
  });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  return body.promoCode as { id: string; code: string; appliesTo: string };
}

async function enableTicketing(eventId: string) {
  await prisma.eventModuleEnablement.upsert({
    where: { eventId_moduleType: { eventId, moduleType: "TICKETING" } },
    create: { eventId, moduleType: "TICKETING", enabled: true },
    update: { enabled: true },
  });
}

/** An organizer whose exhibition (linked to an event) has one 4000 stall per exhibitor that asks. */
async function stallSetup(label: string) {
  const organizer = await bootstrapOrganizer(baseUrl, `promo-stall-${label}`, ts);
  organizerIds.push(organizer.organizerId);
  const exhibitionId = organizer.firstExhibitionId;
  const eventId = (await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId } })).eventId;
  assert.ok(eventId, "bootstrap exhibition is linked to an event");
  eventIds.push(eventId);
  await enableTicketing(eventId);

  const exhibitorWithStall = async (who: string) => {
    const stall = await createStall(baseUrl, organizer.token, exhibitionId, 4000);
    const stallId = stall.body.stall?.id ?? stall.body.id;
    const exhibitor = await applyAsExhibitor(baseUrl, exhibitionId, `promo-${label}-${who}`, ts);
    assert.equal((await approveParticipation(baseUrl, organizer.token, exhibitionId, exhibitor.participationId)).status, 200);
    const select = await fetch(`${baseUrl}/api/exhibitor/participations/${exhibitor.participationId}/stall`, { method: "POST", headers: auth(exhibitor.token), body: JSON.stringify({ stallId }) });
    assert.equal(select.status, 200, await select.clone().text());
    const pay = (promoCode?: string) => fetch(`${baseUrl}/api/exhibitor/participations/${exhibitor.participationId}/payment`, {
      method: "POST",
      headers: auth(exhibitor.token),
      body: JSON.stringify(promoCode ? { promoCode } : {}),
    });
    return { ...exhibitor, pay };
  };
  return { organizer, eventId, exhibitorWithStall };
}

test("a stall code takes money off the stall payment and is recorded on the booking", async () => {
  const { organizer, eventId, exhibitorWithStall } = await stallSetup("discount");
  const promo = await newCode(organizer.token, eventId, "STALL25", { appliesTo: "STALLS" });
  assert.equal(promo.appliesTo, "STALLS");

  const exhibitor = await exhibitorWithStall("a");
  const res = await exhibitor.pay("stall25");
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: body.payment.id } });
  assert.equal(Number(payment.baseAmount), 4000);
  assert.equal(Number(payment.discountAmount), 1000);
  assert.equal(Number(payment.amount), 3000, "the gateway is asked for the discounted amount");
  assert.equal(body.order.amount, 3000);
  const booking = await prisma.stallBooking.findUniqueOrThrow({ where: { id: body.booking.id } });
  assert.equal(booking.promoCodeId, promo.id);
  assert.equal(Number(booking.discountAmount), 1000);

  const list = await fetch(`${baseUrl}/api/organizer/event-promo-codes?eventId=${eventId}`, { headers: auth(organizer.token) }).then((r) => r.json());
  assert.equal(list.promoCodes.find((p: { id: string }) => p.id === promo.id).redemptions, 1, "stall uses count on the organizer's list");
});

test("a ticket-only code, a code that would make the stall free, and an unknown code are refused without starting a payment", async () => {
  const { organizer, eventId, exhibitorWithStall } = await stallSetup("refused");
  await newCode(organizer.token, eventId, "TICKETSONLY", {});
  await newCode(organizer.token, eventId, "ALLFREE", { appliesTo: "ALL", discountType: "FIXED", discountValue: 5000 });
  const exhibitor = await exhibitorWithStall("b");

  for (const [code, expected] of [["TICKETSONLY", "PROMO_NOT_FOR_STALLS"], ["ALLFREE", "PROMO_STALL_NOT_FREE"], ["NOSUCHCODE", "PROMO_NOT_FOUND"]] as const) {
    const res = await exhibitor.pay(code);
    assert.equal(res.status, 409, `${code}: ${await res.clone().text()}`);
    assert.equal((await res.json()).error.code, expected, code);
  }
  assert.equal(await prisma.stallBooking.count({ where: { exhibitionExhibitorId: exhibitor.participationId } }), 0, "no booking was made");
  const participation = await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: exhibitor.participationId } });
  assert.equal(participation.status, "stall_reserved", "the stall is still held for another try");

  // Without the code the exhibitor can still pay the full price.
  const full = await exhibitor.pay();
  assert.equal(full.status, 201, await full.clone().text());
});

test("one usage limit covers visitor tickets and stall bookings together", async () => {
  const { organizer, eventId, exhibitorWithStall } = await stallSetup("shared-limit");
  const promo = await newCode(organizer.token, eventId, "ONLYONCE", { appliesTo: "ALL", maxRedemptions: 1 });

  // A visitor already used it on a ticket order.
  const visitor = await prisma.user.create({ data: { email: `promo-shared-visitor-${ts}@example.com`, passwordHash: "unused", fullName: "Shared Visitor", userType: "visitor" } });
  userIds.push(visitor.id);
  const payment = await prisma.payment.create({ data: { amount: 750, baseAmount: 1000, discountAmount: 250, organizerAmount: 750, currency: "INR", provider: "mock", status: "paid", pricingVersion: { connect: { id: (await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } })).id } } } });
  await prisma.eventTicketOrder.create({
    data: { eventId, userId: visitor.id, paymentId: payment.id, quantity: 1, subtotal: 1000, totalAmount: 750, currency: "INR", status: "PAID", promoCodeId: promo.id, discountAmount: 250 },
  });

  const exhibitor = await exhibitorWithStall("c");
  const res = await exhibitor.pay("ONLYONCE");
  assert.equal(res.status, 409, await res.clone().text());
  assert.equal((await res.json()).error.code, "PROMO_EXHAUSTED");
});

test("two exhibitors racing for the last use: one gets it", async () => {
  const { organizer, eventId, exhibitorWithStall } = await stallSetup("race");
  await newCode(organizer.token, eventId, "LASTSTALL", { appliesTo: "STALLS", maxRedemptions: 1 });
  const [a, b] = [await exhibitorWithStall("d"), await exhibitorWithStall("e")];
  const results = await Promise.all([a.pay("LASTSTALL"), b.pay("LASTSTALL")]);
  const bodies = await Promise.all(results.map((r) => r.clone().text()));
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409], bodies.join(" | "));
  const loser = results.find((r) => r.status === 409)!;
  assert.equal((await loser.json()).error.code, "PROMO_EXHAUSTED");
});

test("registration tickets (reservation, then order) take a ticket code and refuse a stall code", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "promo-registration", ts);
  organizerIds.push(organizer.organizerId);
  const created = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: auth(organizer.token),
    body: JSON.stringify({ eventType: "CONFERENCE", title: `Promo registration ${ts}`, status: "DRAFT", visibility: "public", venue: "Hall A", city: "Pune", startDate: "2027-03-01", endDate: "2027-03-02" }),
  }).then((r) => r.json());
  const eventId = created.event.id as string;
  eventIds.push(eventId);
  await prisma.event.update({ where: { id: eventId }, data: { status: "PUBLISHED" } });
  await enableTicketing(eventId);
  const ticketType = await prisma.eventTicketType.create({ data: { eventId, name: "Delegate", capacity: 50, maxPerOrder: 5, price: 1000, status: "ACTIVE" } });
  await newCode(organizer.token, eventId, "DELEGATE20", { discountValue: 20 });
  await newCode(organizer.token, eventId, "BOOTHONLY", { appliesTo: "STALLS" });

  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `promo-reg:${ts}` },
    body: JSON.stringify({ email: `promo-reg-${ts}@example.com`, password: "TestPassword123!", fullName: "Promo Delegate", userType: "visitor" }),
  }).then((r) => r.json());
  userIds.push(signup.user.id);
  const hold = async () => {
    const res = await fetch(`${baseUrl}/api/event-ticket-reservations`, {
      method: "POST",
      headers: auth(signup.token),
      body: JSON.stringify({ eventTicketTypeId: ticketType.id, attendeeName: "Promo Delegate", attendeeEmail: `promo-reg-${ts}@example.com`, quantity: 1 }),
    });
    const body = await res.json();
    assert.equal(res.status, 201, JSON.stringify(body));
    return body.reservation.id as string;
  };
  const order = (reservationId: string, promoCode: string, key: string) => fetch(`${baseUrl}/api/event-ticket-orders`, {
    method: "POST",
    headers: { ...auth(signup.token), "Idempotency-Key": key },
    body: JSON.stringify({ reservationId, promoCode }),
  });

  const reservationId = await hold();
  const refused = await order(reservationId, "BOOTHONLY", `reg-refused-${ts}`);
  assert.equal(refused.status, 409);
  assert.equal((await refused.json()).error.code, "PROMO_NOT_FOR_TICKETS");
  assert.equal(await prisma.eventTicketOrder.count({ where: { eventId } }), 0, "a refused code creates no order");

  const res = await order(reservationId, "delegate20", `reg-ok-${ts}`);
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  assert.equal(Number(body.order.discountAmount), 200);
  assert.equal(Number(body.order.totalAmount), 800);
  assert.equal(body.checkout.amount, 800);

  const sameKeyOtherCode = await order(reservationId, "BOOTHONLY", `reg-ok-${ts}`);
  assert.equal(sameKeyOtherCode.status, 409, "a different code under the same idempotency key conflicts");
});
