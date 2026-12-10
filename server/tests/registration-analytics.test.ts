import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { app } from "../src/app";

after(async () => {
  await prisma.$disconnect();
});

async function signup(baseUrl: string, email: string, userType: "organizer" | "visitor") {
  const response = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": email },
    body: JSON.stringify({
      email,
      password: "ValidPassword!123",
      fullName: userType === "organizer" ? "Analytics Organizer" : "Analytics Visitor",
      userType,
    }),
  });
  assert.equal(response.status, 201);
  return await response.json() as { token: string; user: { id: string } };
}

test("organizer registration analytics is event-scoped and returns lifecycle metrics", async () => {
  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://localhost:${address.port}`;
  const suffix = Date.now();

  try {
    const organizer = await signup(baseUrl, `registration-analytics-org-${suffix}@example.com`, "organizer");
    const membership = await prisma.organizerMembership.findFirstOrThrow({
      where: { userId: organizer.user.id, status: "active" },
    });

    const event = await prisma.event.create({
      data: {
        organizerId: membership.organizerId,
        ownerId: organizer.user.id,
        title: `Registration Analytics ${suffix}`,
        eventType: "CONFERENCE",
        status: "PUBLISHED",
        visibility: "public",
        startDate: new Date("2027-04-01"),
        endDate: new Date("2027-04-02"),
        moduleEnablements: { create: [{ moduleType: "REGISTRATION", enabled: true }] },
      },
    });

    await prisma.eventRegistrationSettings.create({
      data: { eventId: event.id, enabled: true, capacity: 5, requiresApproval: true },
    });

    await prisma.eventRegistration.createMany({
      data: [
        {
          eventId: event.id,
          fullName: "Confirmed Visitor",
          email: `confirmed-${suffix}@example.com`,
          consentAccepted: true,
          status: "CONFIRMED",
          source: "PUBLIC",
          registeredAt: new Date("2027-03-01T10:00:00Z"),
          confirmedAt: new Date("2027-03-01T10:05:00Z"),
        },
        {
          eventId: event.id,
          fullName: "Pending Visitor",
          email: `pending-${suffix}@example.com`,
          consentAccepted: true,
          status: "PENDING",
          source: "PUBLIC",
          registeredAt: new Date("2027-03-02T10:00:00Z"),
        },
        {
          eventId: event.id,
          fullName: "Cancelled Visitor",
          email: `cancelled-${suffix}@example.com`,
          consentAccepted: true,
          status: "CANCELLED",
          source: "PUBLIC",
          registeredAt: new Date("2027-03-03T10:00:00Z"),
          cancelledAt: new Date("2027-03-03T10:05:00Z"),
        },
      ],
    });

    const response = await fetch(`${baseUrl}/api/organizer/registrations/analytics/${event.id}`, {
      headers: { Authorization: `Bearer ${organizer.token}` },
    });
    assert.equal(response.status, 200);

    const body = await response.json() as {
      totals: { total: number; pending: number; confirmed: number; cancelled: number };
      capacity: { configured: number | null; utilization: number | null };
      approvalRate: number;
      trend: Array<{ date: string; registrations: number }>;
    };

    assert.deepEqual(body.totals, { total: 3, pending: 1, confirmed: 1, cancelled: 1, waitlisted: 0 });
    assert.equal(body.capacity.configured, 5);
    // Pending registrations reserve capacity, so utilization reflects both
    // reserved (PENDING) and confirmed registrations.
    assert.equal(body.capacity.utilization, 40);
    assert.equal(body.approvalRate, 33.33);
    assert.equal(body.trend.length, 30);
    assert.ok(body.trend.every((point) => point.registrations >= 0));

    const otherEvent = await prisma.event.create({
      data: {
        organizerId: membership.organizerId,
        ownerId: organizer.user.id,
        title: `Other Registration Analytics ${suffix}`,
        eventType: "CONFERENCE",
        status: "PUBLISHED",
        visibility: "public",
        startDate: new Date("2027-05-01"),
        endDate: new Date("2027-05-02"),
        moduleEnablements: { create: [{ moduleType: "REGISTRATION", enabled: true }] },
      },
    });

    const otherResponse = await fetch(`${baseUrl}/api/organizer/registrations/analytics/${otherEvent.id}`, {
      headers: { Authorization: `Bearer ${organizer.token}` },
    });
    assert.equal(otherResponse.status, 200);
    const otherBody = await otherResponse.json() as { totals: { total: number } };
    assert.equal(otherBody.totals.total, 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("registration analytics reports the registered → ticketed → checked-in funnel and source split", async () => {
  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://localhost:${address.port}`;
  const suffix = Date.now();

  try {
    const organizer = await signup(baseUrl, `registration-funnel-org-${suffix}@example.com`, "organizer");
    const membership = await prisma.organizerMembership.findFirstOrThrow({
      where: { userId: organizer.user.id, status: "active" },
    });
    const event = await prisma.event.create({
      data: {
        organizerId: membership.organizerId,
        ownerId: organizer.user.id,
        title: `Registration Funnel ${suffix}`,
        eventType: "CONFERENCE",
        status: "PUBLISHED",
        visibility: "public",
        startDate: new Date("2027-06-01"),
        endDate: new Date("2027-06-02"),
        moduleEnablements: { create: [{ moduleType: "REGISTRATION", enabled: true }] },
      },
    });
    const ticketType = await prisma.eventTicketType.create({
      data: { eventId: event.id, name: "General", price: 100, capacity: 50, status: "ACTIVE" },
    });
    const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });

    const makeRegistration = (tag: string, status: "PENDING" | "CONFIRMED" | "CANCELLED", source: "PUBLIC" | "ORGANIZER" = "PUBLIC") =>
      prisma.eventRegistration.create({
        data: { eventId: event.id, fullName: `Funnel ${tag}`, email: `funnel-${tag}-${suffix}@example.com`, consentAccepted: true, status, source },
      });

    // Buy a ticket for a registration and optionally scan it at the door.
    const purchase = async (registrationId: string, tag: string, checkedIn: boolean, orderStatus: "PAID" | "PAYMENT_PENDING" = "PAID") => {
      const reservation = await prisma.eventTicketReservation.create({
        data: {
          eventId: event.id, eventTicketTypeId: ticketType.id, userId: organizer.user.id, eventRegistrationId: registrationId,
          attendeeName: `Funnel ${tag}`, attendeeEmail: `funnel-${tag}-${suffix}@example.com`, quantity: 1, unitPrice: 100,
          status: "CONVERTED", expiresAt: new Date(Date.now() + 600_000),
        },
      });
      const payment = await prisma.payment.create({
        data: { amount: 100, baseAmount: 100, organizerAmount: 100, provider: "test", status: "paid", pricingVersionId: pricingVersion.id },
      });
      const order = await prisma.eventTicketOrder.create({
        data: { eventId: event.id, reservationId: reservation.id, reservations: { connect: { id: reservation.id } }, userId: organizer.user.id, paymentId: payment.id, quantity: 1, unitPrice: 100, subtotal: 100, totalAmount: 100, status: orderStatus },
      });
      await prisma.eventTicket.create({
        data: {
          eventId: event.id, eventTicketOrderId: order.id, eventTicketTypeId: ticketType.id, userId: organizer.user.id,
          attendeeName: `Funnel ${tag}`, attendeeEmail: `funnel-${tag}-${suffix}@example.com`,
          ticketCode: `FUN-${tag}-${suffix}`, qrTokenHash: `hash-${tag}-${suffix}`,
          checkedInAt: checkedIn ? new Date() : null, status: checkedIn ? "USED" : "ACTIVE",
        },
      });
    };

    const a = await makeRegistration("a", "CONFIRMED");              // ticketed + checked in
    const b = await makeRegistration("b", "CONFIRMED");              // ticketed, did not come
    await makeRegistration("c", "PENDING", "ORGANIZER");            // no ticket
    const d = await makeRegistration("d", "CANCELLED");              // cancelled: never counted in the funnel
    const e = await makeRegistration("e", "CONFIRMED");              // unpaid order: not ticketed
    await purchase(a.id, "a", true);
    await purchase(b.id, "b", false);
    await purchase(d.id, "d", true);
    await purchase(e.id, "e", false, "PAYMENT_PENDING");

    const response = await fetch(`${baseUrl}/api/organizer/registrations/analytics/${event.id}`, {
      headers: { Authorization: `Bearer ${organizer.token}` },
    });
    assert.equal(response.status, 200);
    const body = await response.json() as {
      funnel: { registered: number; confirmed: number; ticketed: number; checkedIn: number };
      bySource: Array<{ source: string; count: number }>;
    };
    assert.deepEqual(body.funnel, { registered: 4, confirmed: 3, ticketed: 2, checkedIn: 1 });
    assert.deepEqual(body.bySource, [
      { source: "PUBLIC", count: 4 },
      { source: "ORGANIZER", count: 1 },
      { source: "ADMIN", count: 0 },
    ]);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
