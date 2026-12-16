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
    body: JSON.stringify({ email, password: "ValidPassword!123", fullName: `Mine ${userType}`, userType }),
  });
  assert.equal(response.status, 201);
  return await response.json() as { token: string; user: { id: string } };
}

test("attendees can list and cancel only their own registrations", async () => {
  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://localhost:${address.port}`;
  const suffix = Date.now();

  try {
    const organizer = await signup(baseUrl, `mine-org-${suffix}@example.com`, "organizer");
    const alice = await signup(baseUrl, `mine-alice-${suffix}@example.com`, "visitor");
    const bob = await signup(baseUrl, `mine-bob-${suffix}@example.com`, "visitor");
    const membership = await prisma.organizerMembership.findFirstOrThrow({ where: { userId: organizer.user.id, status: "active" } });
    const makeEvent = (title: string, start: string, end: string) => prisma.event.create({
      data: {
        organizerId: membership.organizerId, ownerId: organizer.user.id, title: `${title} ${suffix}`,
        eventType: "CONFERENCE", status: "PUBLISHED", visibility: "public",
        startDate: new Date(start), endDate: new Date(end),
        moduleEnablements: { create: [{ moduleType: "REGISTRATION", enabled: true }] },
      },
    });
    const future = await makeEvent("Future", "2030-03-01", "2030-03-02");
    const past = await makeEvent("Past", "2020-03-01", "2020-03-02");
    const ticketed = await makeEvent("Ticketed", "2030-04-01", "2030-04-02");

    const register = (eventId: string, userId: string, email: string) => prisma.eventRegistration.create({
      data: { eventId, userId, fullName: "Attendee", email, consentAccepted: true, status: "CONFIRMED" },
    });
    const aliceFuture = await register(future.id, alice.user.id, `mine-alice-${suffix}@example.com`);
    const alicePast = await register(past.id, alice.user.id, `mine-alice-${suffix}@example.com`);
    const aliceTicketed = await register(ticketed.id, alice.user.id, `mine-alice-${suffix}@example.com`);
    await register(future.id, bob.user.id, `mine-bob-${suffix}@example.com`);

    // A paid ticket order tied to the registration blocks self-cancel.
    const ticketType = await prisma.eventTicketType.create({ data: { eventId: ticketed.id, name: "General", price: 100, capacity: 10, status: "ACTIVE" } });
    const reservation = await prisma.eventTicketReservation.create({
      data: {
        eventId: ticketed.id, eventTicketTypeId: ticketType.id, userId: alice.user.id, eventRegistrationId: aliceTicketed.id,
        attendeeName: "Attendee", attendeeEmail: `mine-alice-${suffix}@example.com`, quantity: 1, unitPrice: 100,
        status: "CONVERTED", expiresAt: new Date(Date.now() + 600_000),
      },
    });
    const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });
    const payment = await prisma.payment.create({
      data: { amount: 100, baseAmount: 100, organizerAmount: 100, provider: "test", status: "paid", pricingVersionId: pricingVersion.id },
    });
    await prisma.eventTicketOrder.create({
      data: { eventId: ticketed.id, reservations: { connect: { id: reservation.id } }, userId: alice.user.id, paymentId: payment.id, quantity: 1, unitPrice: 100, subtotal: 100, totalAmount: 100, status: "PAID" },
    });

    const auth = (token: string) => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" });

    const list = await fetch(`${baseUrl}/api/registrations/mine`, { headers: auth(alice.token) });
    assert.equal(list.status, 200);
    const { registrations } = await list.json() as { registrations: Array<{ id: string; event: { title: string } }> };
    assert.deepEqual(registrations.map((r) => r.id).sort(), [aliceFuture.id, alicePast.id, aliceTicketed.id].sort(), "only my own registrations");
    assert.equal((await fetch(`${baseUrl}/api/registrations/mine`)).status, 401);

    const cancel = (token: string, id: string) => fetch(`${baseUrl}/api/registrations/${id}/cancel`, {
      method: "POST", headers: { ...auth(token), "X-Test-Rate-Limit-Key": `cancel-${token.slice(-12)}-${id}` },
    });

    assert.equal((await cancel(bob.token, aliceFuture.id)).status, 404, "someone else's registration looks missing");
    assert.equal((await cancel(alice.token, alicePast.id)).status, 409, "ended events cannot be changed");
    assert.equal((await cancel(alice.token, aliceTicketed.id)).status, 409, "a paid ticket blocks self-cancel");
    assert.equal((await prisma.eventRegistration.findUniqueOrThrow({ where: { id: aliceTicketed.id } })).status, "CONFIRMED");

    const ok = await cancel(alice.token, aliceFuture.id);
    assert.equal(ok.status, 200);
    const row = await prisma.eventRegistration.findUniqueOrThrow({ where: { id: aliceFuture.id } });
    assert.equal(row.status, "CANCELLED");
    assert.equal(row.cancellationReason, "Cancelled by attendee");
    assert.ok(row.cancelledAt);
    assert.equal((await cancel(alice.token, aliceFuture.id)).status, 409, "already cancelled");
    assert.equal((await fetch(`${baseUrl}/api/registrations/${aliceFuture.id}/cancel`, { method: "POST" })).status, 401);

    assert.ok(await prisma.auditLog.findFirst({ where: { action: "eventRegistration.cancelledByAttendee", entityId: aliceFuture.id } }));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("a confirmed seat at an online event shows the join link; other seats and events do not", async () => {
  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://localhost:${address.port}`;
  const suffix = Date.now();
  const link = `https://meet.example.com/reg-${suffix}`;
  try {
    const organizer = await signup(baseUrl, `join-org-${suffix}@example.com`, "organizer");
    const alice = await signup(baseUrl, `join-alice-${suffix}@example.com`, "visitor");
    const membership = await prisma.organizerMembership.findFirstOrThrow({ where: { userId: organizer.user.id, status: "active" } });
    const makeEvent = (title: string, attendanceMode: "IN_PERSON" | "ONLINE") => prisma.event.create({
      data: {
        organizerId: membership.organizerId, ownerId: organizer.user.id, title: `${title} ${suffix}`,
        eventType: "CONFERENCE", status: "PUBLISHED", visibility: "public", attendanceMode, onlineJoinUrl: link,
        startDate: new Date("2030-05-01"), endDate: new Date("2030-05-02"),
      },
    });
    const online = await makeEvent("Online", "ONLINE");
    const pendingOnline = await makeEvent("Pending online", "ONLINE");
    const inPerson = await makeEvent("In person", "IN_PERSON");
    const register = (eventId: string, status: "CONFIRMED" | "PENDING") => prisma.eventRegistration.create({
      data: { eventId, userId: alice.user.id, fullName: "Attendee", email: `join-alice-${suffix}@example.com`, consentAccepted: true, status },
    });
    await register(online.id, "CONFIRMED");
    await register(pendingOnline.id, "PENDING");
    await register(inPerson.id, "CONFIRMED");

    const list = await fetch(`${baseUrl}/api/registrations/mine`, { headers: { Authorization: `Bearer ${alice.token}` } });
    const { registrations } = await list.json() as { registrations: Array<{ event: { id: string; onlineJoinUrl: string | null } }> };
    const linkOf = (id: string) => registrations.find((r) => r.event.id === id)?.event.onlineJoinUrl;
    assert.equal(linkOf(online.id), link);
    assert.equal(linkOf(pendingOnline.id), null, "an unconfirmed seat gets no link");
    assert.equal(linkOf(inPerson.id), null, "an in-person event has none");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
