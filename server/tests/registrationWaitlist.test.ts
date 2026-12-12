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
    body: JSON.stringify({ email, password: "ValidPassword!123", fullName: `Wait ${userType}`, userType }),
  });
  assert.equal(response.status, 201);
  return await response.json() as { token: string; user: { id: string } };
}

test("waitlist queues past capacity and promotes in order when a seat frees up", async () => {
  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://localhost:${address.port}`;
  const suffix = Date.now();

  try {
    const organizer = await signup(baseUrl, `wait-org-${suffix}@example.com`, "organizer");
    const membership = await prisma.organizerMembership.findFirstOrThrow({ where: { userId: organizer.user.id, status: "active" } });
    const event = await prisma.event.create({
      data: {
        organizerId: membership.organizerId,
        ownerId: organizer.user.id,
        title: `Waitlist Expo ${suffix}`,
        eventType: "CONFERENCE",
        status: "PUBLISHED",
        visibility: "public",
        startDate: new Date("2027-03-01"),
        endDate: new Date("2027-03-02"),
        moduleEnablements: { create: [{ moduleType: "REGISTRATION", enabled: true }] },
      },
    });
    const orgHeaders = { Authorization: `Bearer ${organizer.token}`, "Content-Type": "application/json" };

    const putSettings = (body: unknown) =>
      fetch(`${baseUrl}/api/organizer/registrations/settings/${event.id}`, { method: "PUT", headers: orgHeaders, body: JSON.stringify(body) });
    // Registering needs an account: each named person signs up once and keeps their token.
    const tokens = new Map<string, string>();
    const register = async (name: string) => {
      const email = `${name.toLowerCase()}-${suffix}@example.com`;
      if (!tokens.has(name)) tokens.set(name, (await signup(baseUrl, email, "visitor")).token);
      return fetch(`${baseUrl}/api/registrations`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tokens.get(name)}`, "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `${name}-${suffix}` },
        body: JSON.stringify({ eventId: event.id, fullName: name, email, consentAccepted: true }),
      });
    };

    // Capacity 1 and no waitlist: the second person is refused, as before.
    assert.equal((await putSettings({ enabled: true, capacity: 1, requiresApproval: false })).status, 200);
    assert.equal((await register("Alpha")).status, 201);
    assert.equal((await register("Bravo")).status, 409);

    // Waitlist on: the same situation queues the person instead.
    const on = await putSettings({ enabled: true, capacity: 1, requiresApproval: false, waitlistEnabled: true });
    assert.equal(on.status, 200);
    assert.equal(((await on.json()) as { settings: { waitlistEnabled: boolean } }).settings.waitlistEnabled, true);

    const bravo = await register("Bravo");
    assert.equal(bravo.status, 201);
    const bravoRow = ((await bravo.json()) as { registration: { id: string; status: string } }).registration;
    assert.equal(bravoRow.status, "WAITLISTED");
    await new Promise((r) => setTimeout(r, 15));
    const charlie = await register("Charlie");
    const charlieRow = ((await charlie.json()) as { registration: { id: string; status: string } }).registration;
    assert.equal(charlieRow.status, "WAITLISTED");

    // Duplicate waitlist entry is rejected like any active registration.
    assert.equal((await register("Bravo")).status, 409);

    // Waitlisted people do not use capacity and cannot be approved by hand.
    const analytics = await (await fetch(`${baseUrl}/api/organizer/registrations/analytics/${event.id}`, { headers: orgHeaders })).json() as {
      totals: { waitlisted: number; confirmed: number }; capacity: { utilization: number }; funnel: { registered: number };
    };
    assert.equal(analytics.totals.waitlisted, 2);
    assert.equal(analytics.capacity.utilization, 100);
    assert.equal(analytics.funnel.registered, 1);

    const approve = await fetch(`${baseUrl}/api/organizer/registrations/${bravoRow.id}/status`, {
      method: "PATCH", headers: orgHeaders, body: JSON.stringify({ status: "CONFIRMED" }),
    });
    assert.equal(approve.status, 409);
    assert.match(((await approve.json()) as { error: string }).error, /waitlist/i);

    const filtered = await (await fetch(`${baseUrl}/api/organizer/registrations?eventId=${event.id}&status=WAITLISTED`, { headers: orgHeaders })).json() as { total: number };
    assert.equal(filtered.total, 2);

    // Cancelling the confirmed attendee promotes the OLDEST waitlisted person only.
    const alpha = await prisma.eventRegistration.findFirstOrThrow({ where: { eventId: event.id, fullName: "Alpha" } });
    const cancel = await fetch(`${baseUrl}/api/organizer/registrations/${alpha.id}/status`, {
      method: "PATCH", headers: orgHeaders, body: JSON.stringify({ status: "CANCELLED" }),
    });
    assert.equal(cancel.status, 200);
    const afterCancel = await prisma.eventRegistration.findMany({ where: { id: { in: [bravoRow.id, charlieRow.id] } } });
    assert.equal(afterCancel.find((r) => r.id === bravoRow.id)?.status, "CONFIRMED");
    assert.ok(afterCancel.find((r) => r.id === bravoRow.id)?.confirmedAt);
    assert.equal(afterCancel.find((r) => r.id === charlieRow.id)?.status, "WAITLISTED");
    assert.ok(await prisma.auditLog.findFirst({ where: { action: "eventRegistration.promotedFromWaitlist", entityId: bravoRow.id } }));

    // Raising the capacity promotes the next person without any cancellation.
    const raise = await putSettings({ enabled: true, capacity: 2, requiresApproval: false, waitlistEnabled: true });
    assert.equal(((await raise.json()) as { promotedFromWaitlist: number }).promotedFromWaitlist, 1);
    assert.equal((await prisma.eventRegistration.findUniqueOrThrow({ where: { id: charlieRow.id } })).status, "CONFIRMED");

    // With approval required, a promoted person lands in PENDING, and a waitlisted person can cancel themselves.
    assert.equal((await putSettings({ enabled: true, capacity: 2, requiresApproval: true, waitlistEnabled: true })).status, 200);
    const delta = await register("Delta");
    const deltaRow = ((await delta.json()) as { registration: { id: string; status: string } }).registration;
    assert.equal(deltaRow.status, "WAITLISTED");
    const echo = await register("Echo");
    const echoRow = ((await echo.json()) as { registration: { id: string; status: string } }).registration;
    assert.equal(echoRow.status, "WAITLISTED");
    const bulk = await fetch(`${baseUrl}/api/organizer/registrations/bulk-status`, {
      method: "POST", headers: orgHeaders, body: JSON.stringify({ eventId: event.id, status: "CANCELLED", ids: [charlieRow.id] }),
    });
    assert.equal(bulk.status, 200);
    const delta2 = await prisma.eventRegistration.findUniqueOrThrow({ where: { id: deltaRow.id } });
    assert.equal(delta2.status, "PENDING", "promoted into an approval-required event waits for approval");
    assert.equal((await prisma.eventRegistration.findUniqueOrThrow({ where: { id: echoRow.id } })).status, "WAITLISTED");

    const echoUser = await signup(baseUrl, `wait-echo-${suffix}@example.com`, "visitor");
    await prisma.eventRegistration.update({ where: { id: echoRow.id }, data: { userId: echoUser.user.id } });
    const mine = await (await fetch(`${baseUrl}/api/registrations/mine`, { headers: { Authorization: `Bearer ${echoUser.token}` } })).json() as { registrations: Array<{ status: string }> };
    assert.equal(mine.registrations[0].status, "WAITLISTED");
    const selfCancel = await fetch(`${baseUrl}/api/registrations/${echoRow.id}/cancel`, {
      method: "POST", headers: { Authorization: `Bearer ${echoUser.token}`, "X-Test-Rate-Limit-Key": `echo-cancel-${suffix}` },
    });
    assert.equal(selfCancel.status, 200);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("waitlisted and promoted attendees get their own notification wording", async () => {
  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://localhost:${address.port}`;
  const suffix = Date.now();

  const intents = async (registrationId: string, expected: number) => {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const rows = await prisma.notificationIntent.findMany({ where: { entity_id: registrationId }, orderBy: { created_at: "asc" } });
      if (rows.length >= expected) return rows.map((row) => ({ type: row.event_type, payload: row.payload as { title: string; message: string } }));
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error("notification intents were not enqueued");
  };

  try {
    const organizer = await signup(baseUrl, `wait-notify-org-${suffix}@example.com`, "organizer");
    const holder = await signup(baseUrl, `wait-notify-holder-${suffix}@example.com`, "visitor");
    const waiter = await signup(baseUrl, `wait-notify-waiter-${suffix}@example.com`, "visitor");
    const membership = await prisma.organizerMembership.findFirstOrThrow({ where: { userId: organizer.user.id, status: "active" } });
    const event = await prisma.event.create({
      data: {
        organizerId: membership.organizerId,
        ownerId: organizer.user.id,
        title: `Notify Expo ${suffix}`,
        eventType: "CONFERENCE",
        status: "PUBLISHED",
        visibility: "public",
        startDate: new Date("2027-03-01"),
        endDate: new Date("2027-03-02"),
        moduleEnablements: { create: [{ moduleType: "REGISTRATION", enabled: true }] },
      },
    });
    await prisma.eventRegistrationSettings.create({ data: { eventId: event.id, enabled: true, capacity: 1, requiresApproval: false, waitlistEnabled: true } });

    const register = async (user: { token: string; user: { id: string } }, name: string) => {
      const response = await fetch(`${baseUrl}/api/registrations`, {
        method: "POST",
        headers: { Authorization: `Bearer ${user.token}`, "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `${name}-${suffix}` },
        body: JSON.stringify({ eventId: event.id, fullName: name, email: `${name.toLowerCase()}-${suffix}@example.com`, consentAccepted: true }),
      });
      assert.equal(response.status, 201);
      return ((await response.json()) as { registration: { id: string; status: string } }).registration;
    };

    const held = await register(holder, "Holder");
    assert.equal(held.status, "CONFIRMED");
    const waiting = await register(waiter, "Waiter");
    assert.equal(waiting.status, "WAITLISTED");

    const [onList] = await intents(waiting.id, 1);
    assert.equal(onList.payload.title, "You're on the waitlist");
    assert.match(onList.payload.message, /waitlist/i);
    assert.match(onList.payload.message, /Notify Expo/);

    const cancel = await fetch(`${baseUrl}/api/registrations/${held.id}/cancel`, {
      method: "POST",
      headers: { Authorization: `Bearer ${holder.token}`, "X-Test-Rate-Limit-Key": `holder-cancel-${suffix}` },
    });
    assert.equal(cancel.status, 200);

    const all = await intents(waiting.id, 2);
    const promoted = all.find((row) => row.type === "REGISTRATION_CONFIRMED");
    assert.ok(promoted, "the promoted person is told they are confirmed");
    assert.equal(promoted.payload.title, "A seat opened up");
    assert.match(promoted.payload.message, /now confirmed/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
