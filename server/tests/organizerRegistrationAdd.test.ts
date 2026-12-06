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
    body: JSON.stringify({ email, password: "ValidPassword!123", fullName: `Add ${userType}`, userType }),
  });
  assert.equal(response.status, 201);
  return await response.json() as { token: string; user: { id: string } };
}

test("organizer can add an attendee by hand within capacity and tenant scope", async () => {
  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://localhost:${address.port}`;
  const suffix = Date.now();

  try {
    const organizer = await signup(baseUrl, `add-org-${suffix}@example.com`, "organizer");
    const other = await signup(baseUrl, `add-other-${suffix}@example.com`, "organizer");
    const visitorEmail = `add-visitor-${suffix}@example.com`;
    const visitor = await signup(baseUrl, visitorEmail, "visitor");
    const membership = await prisma.organizerMembership.findFirstOrThrow({ where: { userId: organizer.user.id, status: "active" } });
    const event = await prisma.event.create({
      data: {
        organizerId: membership.organizerId, ownerId: organizer.user.id, title: `Add Attendee ${suffix}`,
        eventType: "CONFERENCE", status: "PUBLISHED", visibility: "public",
        startDate: new Date("2027-03-01"), endDate: new Date("2027-03-02"),
        moduleEnablements: { create: [{ moduleType: "REGISTRATION", enabled: true }] },
      },
    });
    await prisma.eventRegistrationSettings.create({ data: { eventId: event.id, capacity: 2, enabled: true, requiresApproval: true } });

    const post = (token: string | null, body: unknown) =>
      fetch(`${baseUrl}/api/organizer/registrations`, {
        method: "POST",
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `add-${token?.slice(-12) ?? "anon"}` },
        body: JSON.stringify(body),
      });

    // Walk-in without an account: confirmed, source ORGANIZER, no consent claimed, no user link.
    const walkIn = await post(organizer.token, { eventId: event.id, fullName: "Walk In Guest", email: `Walk-In-${suffix}@Example.com`, phone: "9999999999", companyName: "Acme" });
    assert.equal(walkIn.status, 201);
    const { registration } = await walkIn.json() as { registration: { id: string; status: string; source: string; email: string; userId: string | null; consentAccepted: boolean; confirmedAt: string | null } };
    assert.equal(registration.status, "CONFIRMED");
    assert.equal(registration.source, "ORGANIZER");
    assert.equal(registration.email, `walk-in-${suffix}@example.com`, "email is normalized");
    assert.equal(registration.userId, null);
    assert.equal(registration.consentAccepted, false);
    assert.ok(registration.confirmedAt);

    // Duplicate email is refused.
    const duplicate = await post(organizer.token, { eventId: event.id, fullName: "Walk In Guest", email: `walk-in-${suffix}@example.com` });
    assert.equal(duplicate.status, 409);

    // An email that belongs to an existing account is linked to it.
    const linked = await post(organizer.token, { eventId: event.id, fullName: "Existing Visitor", email: visitorEmail });
    assert.equal(linked.status, 201);
    assert.equal(((await linked.json()) as { registration: { userId: string | null } }).registration.userId, visitor.user.id);

    // Capacity (2) is now full.
    const full = await post(organizer.token, { eventId: event.id, fullName: "One Too Many", email: `extra-${suffix}@example.com` });
    assert.equal(full.status, 409);
    assert.match(((await full.json()) as { error: string }).error, /capacity/i);
    assert.equal(await prisma.eventRegistration.count({ where: { eventId: event.id } }), 2);

    // Authorization and validation.
    assert.equal((await post(other.token, { eventId: event.id, fullName: "Intruder", email: `intruder-${suffix}@example.com` })).status, 404);
    assert.ok([401, 403].includes((await post(visitor.token, { eventId: event.id, fullName: "Nope Nope", email: `nope-${suffix}@example.com` })).status));
    assert.equal((await post(null, { eventId: event.id, fullName: "Anon Anon", email: `anon-${suffix}@example.com` })).status, 401);
    assert.equal((await post(organizer.token, { eventId: event.id, fullName: "A", email: "bad" })).status, 400);
    assert.equal((await post(organizer.token, { eventId: "nope", fullName: "Valid Name", email: `v-${suffix}@example.com` })).status, 400);

    const audit = await prisma.auditLog.findFirst({ where: { action: "eventRegistration.addedByOrganizer", entityId: registration.id } });
    assert.ok(audit, "adding an attendee must be audited");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
