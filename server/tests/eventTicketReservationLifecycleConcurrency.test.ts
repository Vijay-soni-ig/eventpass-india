import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const userIds: string[] = [];
const organizerIds: string[] = [];
const eventIds: string[] = [];
const ticketTypeIds: string[] = [];
const reservationIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  if (eventIds.length) {
    const orders = await prisma.eventTicketOrder.findMany({
      where: { eventId: { in: eventIds } },
      select: { id: true, paymentId: true },
    });
    const orderIds = orders.map((order) => order.id);
    const paymentIds = orders.map((order) => order.paymentId);
    if (orderIds.length) {
      await prisma.eventTicket.deleteMany({ where: { eventTicketOrderId: { in: orderIds } } });
      await prisma.eventTicketOrder.deleteMany({ where: { id: { in: orderIds } } });
    }
    if (paymentIds.length) {
      await prisma.refund.deleteMany({ where: { paymentId: { in: paymentIds } } });
      await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
    }
  }
  if (reservationIds.length) await prisma.eventTicketReservation.deleteMany({ where: { id: { in: reservationIds } } });
  if (ticketTypeIds.length) await prisma.eventTicketType.deleteMany({ where: { id: { in: ticketTypeIds } } });
  if (eventIds.length) {
    await prisma.eventModuleEnablement.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
  }
  if (organizerIds.length) {
    await prisma.organizerMembership.deleteMany({ where: { organizerId: { in: organizerIds } } });
    await prisma.organizer.deleteMany({ where: { id: { in: organizerIds } } });
  }
  if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await stop();
  await prisma.$disconnect();
});

async function signup(email: string, userType: "organizer" | "visitor") {
  const response = await fetch(baseUrl + "/api/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email,
      password: "TestPassword123!",
      fullName: "Reservation Lifecycle Test",
      userType,
    }),
  });
  const body = await response.json();
  assert.equal(response.status, 201, JSON.stringify(body));
  userIds.push(body.user.id);
  return { id: body.user.id as string, token: body.token as string };
}

async function createTicketingFixture(label: string) {
  const organizer = await signup(`event-lock-${label}-org-${ts}@example.com`, "organizer");
  const visitor = await signup(`event-lock-${label}-visitor-${ts}@example.com`, "visitor");
  const membership = await prisma.organizerMembership.findFirstOrThrow({
    where: { userId: organizer.id, status: "active" },
  });
  organizerIds.push(membership.organizerId);

  const event = await prisma.event.create({
    data: {
      organizerId: membership.organizerId,
      ownerId: organizer.id,
      title: `Event Lock ${label} ${ts}`,
      eventType: "CONFERENCE",
      status: "PUBLISHED",
      visibility: "public",
      startDate: new Date("2030-01-01T10:00:00Z"),
      endDate: new Date("2030-01-01T18:00:00Z"),
      moduleEnablements: { create: [{ moduleType: "TICKETING", enabled: true }] },
    },
  });
  eventIds.push(event.id);

  const ticketType = await prisma.eventTicketType.create({
    data: {
      eventId: event.id,
      name: `Event Lock Ticket ${label}`,
      price: 0,
      currency: "INR",
      capacity: 5,
      maxPerOrder: 2,
      status: "ACTIVE",
    },
  });
  ticketTypeIds.push(ticketType.id);
  return { visitor, event, ticketType };
}

async function holdEventPause(eventId: string) {
  let release!: () => void;
  let signalLocked!: () => void;
  const lockAcquired = new Promise<void>((resolve) => { signalLocked = resolve; });
  const hold = new Promise<void>((resolve) => { release = resolve; });
  const transition = prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "events" WHERE "id" = ${eventId} FOR UPDATE`;
    await tx.event.update({ where: { id: eventId }, data: { status: "PAUSED" } });
    signalLocked();
    await hold;
  });
  await lockAcquired;
  return { release, transition };
}

async function waitForBlockedEventLock(operation: "event-ticket-reservation" | "event-ticket-order") {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const rows = await prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*)::bigint AS count
      FROM pg_stat_activity
      WHERE pid <> pg_backend_pid()
        AND wait_event_type = 'Lock'
        AND cardinality(pg_blocking_pids(pid)) > 0
        AND query LIKE ${"%" + operation + "%"}
    `;
    if (Number(rows[0]?.count ?? 0n) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.fail(`The ${operation} request did not block on the Event row lock`);
}

test("new ticket reservations serialize with an in-flight Event pause", async () => {
  const { visitor, event, ticketType } = await createTicketingFixture("reservation");
  const held = await holdEventPause(event.id);
  const responsePromise = fetch(`${baseUrl}/api/event-ticket-reservations`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${visitor.token}`,
      "Idempotency-Key": `event-pause-reservation-${ts}`,
    },
    body: JSON.stringify({
      eventTicketTypeId: ticketType.id,
      attendeeName: "Event Pause Visitor",
      attendeeEmail: `event-lock-reservation-visitor-${ts}@example.com`,
      quantity: 1,
    }),
  });
  try {
    await waitForBlockedEventLock("event-ticket-reservation");
  } finally {
    held.release();
    await held.transition;
  }

  const response = await responsePromise;
  assert.equal(response.status, 404, await response.text());
  assert.equal(await prisma.eventTicketReservation.count({ where: { eventTicketTypeId: ticketType.id } }), 0,
    "a reservation must not be created after the Event pause commits");
});

test("ticket order creation serializes with an in-flight Event pause", async () => {
  const { visitor, event, ticketType } = await createTicketingFixture("order");
  const reservation = await prisma.eventTicketReservation.create({
    data: {
      eventId: event.id,
      eventTicketTypeId: ticketType.id,
      userId: visitor.id,
      attendeeName: "Event Pause Order Visitor",
      attendeeEmail: `event-lock-order-visitor-${ts}@example.com`,
      quantity: 1,
      unitPrice: 0,
      currency: "INR",
      status: "ACTIVE",
      expiresAt: new Date(Date.now() + 10 * 60_000),
    },
  });
  reservationIds.push(reservation.id);

  const held = await holdEventPause(event.id);
  const responsePromise = fetch(`${baseUrl}/api/event-ticket-orders`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${visitor.token}`,
      "Idempotency-Key": `event-pause-order-${ts}`,
    },
    body: JSON.stringify({ reservationId: reservation.id }),
  });
  try {
    await waitForBlockedEventLock("event-ticket-order");
  } finally {
    held.release();
    await held.transition;
  }

  const response = await responsePromise;
  assert.equal(response.status, 409, await response.text());
  assert.equal(await prisma.eventTicketOrder.count({ where: { reservations: { some: { id: reservation.id } } } }), 0,
    "an order must not be created after the Event pause commits");
  assert.equal(await prisma.payment.count({ where: { eventTicketOrder: { is: { reservations: { some: { id: reservation.id } } } } } }), 0,
    "a rejected order must not create a payment");
});
test("reservation cancellation and order creation serialize on the reservation row", async () => {
  const suffix = ts;
  const organizer = await signup(`reservation-race-org-${suffix}@example.com`, "organizer");
  const visitor = await signup(`reservation-race-visitor-${suffix}@example.com`, "visitor");
  const membership = await prisma.organizerMembership.findFirstOrThrow({
    where: { userId: organizer.id, status: "active" },
  });
  organizerIds.push(membership.organizerId);

  const event = await prisma.event.create({
    data: {
      organizerId: membership.organizerId,
      ownerId: organizer.id,
      title: `Reservation Lifecycle ${suffix}`,
      eventType: "CONFERENCE",
      status: "PUBLISHED",
      visibility: "public",
      startDate: new Date("2030-01-01T10:00:00Z"),
      endDate: new Date("2030-01-01T18:00:00Z"),
      moduleEnablements: { create: [{ moduleType: "TICKETING", enabled: true }] },
    },
  });
  eventIds.push(event.id);

  const ticketType = await prisma.eventTicketType.create({
    data: {
      eventId: event.id,
      name: "Free Lifecycle Ticket",
      price: 0,
      currency: "INR",
      capacity: 2,
      maxPerOrder: 1,
      maxPerAttendee: 1,
      status: "ACTIVE",
    },
  });
  ticketTypeIds.push(ticketType.id);

  const reservation = await prisma.eventTicketReservation.create({
    data: {
      eventId: event.id,
      eventTicketTypeId: ticketType.id,
      userId: visitor.id,
      attendeeName: "Reservation Lifecycle Visitor",
      attendeeEmail: `reservation-race-visitor-${suffix}@example.com`,
      quantity: 1,
      unitPrice: 0,
      currency: "INR",
      status: "ACTIVE",
      expiresAt: new Date(Date.now() + 10 * 60_000),
    },
  });
  reservationIds.push(reservation.id);

  const [cancelResponse, orderResponse] = await Promise.all([
    fetch(`${baseUrl}/api/event-ticket-reservations/${reservation.id}/cancel`, {
      method: "POST",
      headers: { Authorization: `Bearer ${visitor.token}` },
    }),
    fetch(`${baseUrl}/api/event-ticket-orders`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${visitor.token}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `reservation-race-order-${suffix}`,
      },
      body: JSON.stringify({ reservationId: reservation.id }),
    }),
  ]);

  assert.ok([200, 409].includes(cancelResponse.status), `unexpected cancellation status ${cancelResponse.status}`);
  assert.ok([201, 409].includes(orderResponse.status), `unexpected order status ${orderResponse.status}`);
  assert.equal(
    [cancelResponse.status, orderResponse.status].filter((status) => status === 409).length,
    1,
    "exactly one competing lifecycle operation must lose",
  );

  const persisted = await prisma.eventTicketReservation.findUniqueOrThrow({
    where: { id: reservation.id },
    include: { order: true },
  });
  const orderCount = await prisma.eventTicketOrder.count({ where: { reservations: { some: { id: reservation.id } } } });

  if (persisted.order) {
    assert.equal(orderResponse.status, 201, "the order request must be the winning operation");
    assert.equal(cancelResponse.status, 409, "an existing order prevents reservation cancellation");
    // A free ticket's order is settled at once, which converts the reservation; a priced order
    // keeps it ACTIVE until payment reconciliation. Either way it must never read CANCELLED.
    assert.equal(
      persisted.status,
      persisted.order.status === "PAID" ? "CONVERTED" : "ACTIVE",
      "an ordered reservation is converted once paid, and otherwise stays active for payment reconciliation",
    );
    assert.equal(orderCount, 1);
  } else {
    assert.equal(cancelResponse.status, 200, "cancellation is the winning operation");
    assert.equal(orderResponse.status, 409, "order creation must reject a reservation cancelled first");
    assert.equal(persisted.status, "CANCELLED");
    assert.equal(orderCount, 0);
  }

  const cancellationAuditCount = await prisma.auditLog.count({
    where: { action: "eventTicketReservation.cancelled", entityId: reservation.id, actorUserId: visitor.id },
  });
  assert.equal(cancellationAuditCount, cancelResponse.status === 200 ? 1 : 0);
});


test("ticket reservation API rejects requests when TICKETING is disabled without creating a reservation", async () => {
  const suffix = `ticketing-disabled-${ts}`;
  const organizer = await signup(`${suffix}-org@example.com`, "organizer");
  const visitor = await signup(`${suffix}-visitor@example.com`, "visitor");
  const membership = await prisma.organizerMembership.findFirstOrThrow({
    where: { userId: organizer.id, status: "active" },
  });
  organizerIds.push(membership.organizerId);

  const event = await prisma.event.create({
    data: {
      organizerId: membership.organizerId,
      ownerId: organizer.id,
      title: `Ticketing Disabled ${suffix}`,
      eventType: "CONFERENCE",
      status: "PUBLISHED",
      visibility: "public",
      startDate: new Date("2030-01-01T10:00:00Z"),
      endDate: new Date("2030-01-01T18:00:00Z"),
    },
  });
  eventIds.push(event.id);

  const ticketType = await prisma.eventTicketType.create({
    data: {
      eventId: event.id,
      name: "Disabled Module Ticket",
      price: 0,
      currency: "INR",
      capacity: 10,
      maxPerOrder: 2,
      status: "ACTIVE",
    },
  });
  ticketTypeIds.push(ticketType.id);

  const response = await fetch(`${baseUrl}/api/event-ticket-reservations`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${visitor.token}`,
    },
    body: JSON.stringify({
      eventTicketTypeId: ticketType.id,
      attendeeName: "Ticketing Disabled Visitor",
      attendeeEmail: `${suffix}-visitor@example.com`,
      quantity: 1,
    }),
  });

  assert.equal(response.status, 409, await response.text());
  assert.equal(
    await prisma.eventTicketReservation.count({ where: { eventTicketTypeId: ticketType.id } }),
    0,
    "a disabled ticketing module must not create or reserve inventory",
  );
});

test("ticket order API rejects a reservation if TICKETING is disabled after reservation creation", async () => {
  const suffix = `ticketing-disabled-before-order-${ts}`;
  const organizer = await signup(`${suffix}-org@example.com`, "organizer");
  const visitor = await signup(`${suffix}-visitor@example.com`, "visitor");
  const membership = await prisma.organizerMembership.findFirstOrThrow({
    where: { userId: organizer.id, status: "active" },
  });
  organizerIds.push(membership.organizerId);

  const event = await prisma.event.create({
    data: {
      organizerId: membership.organizerId,
      ownerId: organizer.id,
      title: `Ticketing Disabled Before Order ${suffix}`,
      eventType: "CONFERENCE",
      status: "PUBLISHED",
      visibility: "public",
      startDate: new Date("2030-01-01T10:00:00Z"),
      endDate: new Date("2030-01-01T18:00:00Z"),
      moduleEnablements: { create: [{ moduleType: "TICKETING", enabled: true }] },
    },
  });
  eventIds.push(event.id);

  const ticketType = await prisma.eventTicketType.create({
    data: {
      eventId: event.id,
      name: "Ticketing Toggle Ticket",
      price: 0,
      currency: "INR",
      capacity: 5,
      maxPerOrder: 1,
      status: "ACTIVE",
    },
  });
  ticketTypeIds.push(ticketType.id);

  const reservation = await prisma.eventTicketReservation.create({
    data: {
      eventId: event.id,
      eventTicketTypeId: ticketType.id,
      userId: visitor.id,
      attendeeName: "Ticketing Toggle Visitor",
      attendeeEmail: `${suffix}-visitor@example.com`,
      quantity: 1,
      unitPrice: 0,
      currency: "INR",
      status: "ACTIVE",
      expiresAt: new Date(Date.now() + 10 * 60_000),
    },
  });
  reservationIds.push(reservation.id);

  await prisma.eventModuleEnablement.deleteMany({
    where: { eventId: event.id, moduleType: "TICKETING" },
  });

  const response = await fetch(`${baseUrl}/api/event-ticket-orders`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${visitor.token}`,
      "Content-Type": "application/json",
      "Idempotency-Key": `${suffix}-order`,
    },
    body: JSON.stringify({ reservationId: reservation.id }),
  });

  assert.equal(response.status, 409, await response.text());
  assert.equal(
    await prisma.eventTicketOrder.count({ where: { reservations: { some: { id: reservation.id } } } }),
    0,
    "disabling TICKETING must prevent order creation for an existing reservation",
  );
  assert.equal(
    await prisma.eventTicketReservation.count({
      where: { id: reservation.id, status: "ACTIVE" },
    }),
    1,
    "the rejected order request must not mutate the visitor's reservation",
  );
});

test("ticket order API rejects an existing reservation after its event is unpublished", async () => {
  const suffix = `event-unpublished-before-order-${ts}`;
  const organizer = await signup(`${suffix}-org@example.com`, "organizer");
  const visitor = await signup(`${suffix}-visitor@example.com`, "visitor");
  const membership = await prisma.organizerMembership.findFirstOrThrow({
    where: { userId: organizer.id, status: "active" },
  });
  organizerIds.push(membership.organizerId);

  const event = await prisma.event.create({
    data: {
      organizerId: membership.organizerId,
      ownerId: organizer.id,
      title: `Unpublished Before Order ${suffix}`,
      eventType: "CONFERENCE",
      status: "PUBLISHED",
      visibility: "public",
      startDate: new Date("2030-01-01T10:00:00Z"),
      endDate: new Date("2030-01-01T18:00:00Z"),
      moduleEnablements: { create: [{ moduleType: "TICKETING", enabled: true }] },
    },
  });
  eventIds.push(event.id);

  const ticketType = await prisma.eventTicketType.create({
    data: {
      eventId: event.id,
      name: "Unpublish Lifecycle Ticket",
      price: 0,
      currency: "INR",
      capacity: 5,
      maxPerOrder: 1,
      status: "ACTIVE",
    },
  });
  ticketTypeIds.push(ticketType.id);

  const reservation = await prisma.eventTicketReservation.create({
    data: {
      eventId: event.id,
      eventTicketTypeId: ticketType.id,
      userId: visitor.id,
      attendeeName: "Unpublish Lifecycle Visitor",
      attendeeEmail: `${suffix}-visitor@example.com`,
      quantity: 1,
      unitPrice: 0,
      currency: "INR",
      status: "ACTIVE",
      expiresAt: new Date(Date.now() + 10 * 60_000),
    },
  });
  reservationIds.push(reservation.id);

  // Model the organizer unpublishing the event after the visitor reserved.
  await prisma.event.update({ where: { id: event.id }, data: { status: "DRAFT" } });

  const response = await fetch(`${baseUrl}/api/event-ticket-orders`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${visitor.token}`,
      "Content-Type": "application/json",
      "Idempotency-Key": `${suffix}-order`,
    },
    body: JSON.stringify({ reservationId: reservation.id }),
  });

  assert.equal(response.status, 409, await response.text());
  assert.equal(
    await prisma.eventTicketOrder.count({ where: { reservations: { some: { id: reservation.id } } } }),
    0,
    "unpublishing the event must prevent order creation from an existing reservation",
  );
  assert.equal(
    await prisma.eventTicketReservation.count({
      where: { id: reservation.id, status: "ACTIVE" },
    }),
    1,
    "rejecting an order for an unpublished event must not mutate the reservation",
  );
});

test("ticket order API rejects an existing reservation after its event is archived", async () => {
  const suffix = `event-archived-before-order-${ts}`;
  const organizer = await signup(`${suffix}-org@example.com`, "organizer");
  const visitor = await signup(`${suffix}-visitor@example.com`, "visitor");
  const membership = await prisma.organizerMembership.findFirstOrThrow({
    where: { userId: organizer.id, status: "active" },
  });
  organizerIds.push(membership.organizerId);

  const event = await prisma.event.create({
    data: {
      organizerId: membership.organizerId,
      ownerId: organizer.id,
      title: `Archived Before Order ${suffix}`,
      eventType: "CONFERENCE",
      status: "PUBLISHED",
      visibility: "public",
      startDate: new Date("2030-01-01T10:00:00Z"),
      endDate: new Date("2030-01-01T18:00:00Z"),
      moduleEnablements: { create: [{ moduleType: "TICKETING", enabled: true }] },
    },
  });
  eventIds.push(event.id);

  const ticketType = await prisma.eventTicketType.create({
    data: {
      eventId: event.id,
      name: "Archived Lifecycle Ticket",
      price: 0,
      currency: "INR",
      capacity: 5,
      maxPerOrder: 1,
      status: "ACTIVE",
    },
  });
  ticketTypeIds.push(ticketType.id);

  const reservation = await prisma.eventTicketReservation.create({
    data: {
      eventId: event.id,
      eventTicketTypeId: ticketType.id,
      userId: visitor.id,
      attendeeName: "Archived Lifecycle Visitor",
      attendeeEmail: `${suffix}-visitor@example.com`,
      quantity: 1,
      unitPrice: 0,
      currency: "INR",
      status: "ACTIVE",
      expiresAt: new Date(Date.now() + 10 * 60_000),
    },
  });
  reservationIds.push(reservation.id);

  const archiveResponse = await fetch(`${baseUrl}/api/events/${event.id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${organizer.token}` },
  });
  assert.equal(archiveResponse.status, 204, await archiveResponse.text());

  const response = await fetch(`${baseUrl}/api/event-ticket-orders`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${visitor.token}`,
      "Content-Type": "application/json",
      "Idempotency-Key": `${suffix}-order`,
    },
    body: JSON.stringify({ reservationId: reservation.id }),
  });

  assert.equal(response.status, 409, await response.text());
  assert.equal(
    await prisma.eventTicketOrder.count({ where: { reservations: { some: { id: reservation.id } } } }),
    0,
    "archiving the event must prevent order creation from an existing reservation",
  );
  assert.equal(
    await prisma.eventTicketReservation.count({
      where: { id: reservation.id, status: "ACTIVE" },
    }),
    1,
    "rejecting an order for an archived event must not mutate the reservation",
  );
});

