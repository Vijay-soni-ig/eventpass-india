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
    body: JSON.stringify({ email, password: "ValidPassword!123", fullName: `Bulk ${userType}`, userType }),
  });
  assert.equal(response.status, 201);
  return await response.json() as { token: string; user: { id: string } };
}

async function makeEvent(userId: string, title: string) {
  const membership = await prisma.organizerMembership.findFirstOrThrow({ where: { userId, status: "active" } });
  return prisma.event.create({
    data: {
      organizerId: membership.organizerId,
      ownerId: userId,
      title,
      eventType: "CONFERENCE",
      status: "PUBLISHED",
      visibility: "public",
      startDate: new Date("2027-03-01"),
      endDate: new Date("2027-03-02"),
      moduleEnablements: { create: [{ moduleType: "REGISTRATION", enabled: true }] },
    },
  });
}

async function addRegistration(eventId: string, name: string, status: "PENDING" | "CONFIRMED" | "CANCELLED", suffix: number) {
  return prisma.eventRegistration.create({
    data: {
      eventId,
      fullName: name,
      email: `${name.toLowerCase().replace(/\W+/g, "-")}-${suffix}@example.com`,
      consentAccepted: true,
      status,
    },
  });
}

test("bulk approve/cancel applies per row, respects capacity and tenant isolation", async () => {
  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://localhost:${address.port}`;
  const suffix = Date.now();

  try {
    const organizer = await signup(baseUrl, `bulk-org-${suffix}@example.com`, "organizer");
    const other = await signup(baseUrl, `bulk-other-${suffix}@example.com`, "organizer");
    const visitor = await signup(baseUrl, `bulk-visitor-${suffix}@example.com`, "visitor");
    const event = await makeEvent(organizer.user.id, `Bulk Expo ${suffix}`);
    const otherEvent = await makeEvent(other.user.id, `Other Expo ${suffix}`);

    // Capacity 3 with one already-confirmed row: only two of the three pending rows fit.
    await prisma.eventRegistrationSettings.create({
      data: { eventId: event.id, capacity: 3, enabled: true, requiresApproval: true },
    });
    const confirmed = await addRegistration(event.id, "Already Confirmed", "CONFIRMED", suffix);
    const p1 = await addRegistration(event.id, "Pending One", "PENDING", suffix);
    const p2 = await addRegistration(event.id, "Pending Two", "PENDING", suffix);
    const cancelled = await addRegistration(event.id, "Was Cancelled", "CANCELLED", suffix);
    const foreign = await addRegistration(otherEvent.id, "Foreign Visitor", "PENDING", suffix);

    const post = (token: string, body: unknown) =>
      fetch(`${baseUrl}/api/organizer/registrations/bulk-status`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `bulk-${token.slice(-12)}` },
        body: JSON.stringify(body),
      });

    // Approve everything, including a cancelled row, an already-confirmed row and a foreign id.
    const approve = await post(organizer.token, {
      eventId: event.id,
      status: "CONFIRMED",
      ids: [p1.id, p2.id, confirmed.id, cancelled.id, foreign.id, p1.id],
    });
    assert.equal(approve.status, 200);
    const body = await approve.json() as { results: Array<{ id: string; outcome: string; message?: string }>; summary: { updated: number; skipped: number; failed: number } };
    const outcome = (id: string) => body.results.find((r) => r.id === id);
    assert.equal(body.results.length, 5, "duplicate ids are collapsed");
    assert.equal(outcome(p1.id)?.outcome, "updated");
    assert.equal(outcome(p2.id)?.outcome, "updated");
    assert.equal(outcome(confirmed.id)?.outcome, "skipped");
    assert.equal(outcome(cancelled.id)?.outcome, "skipped");
    assert.equal(outcome(foreign.id)?.outcome, "failed");
    assert.equal(outcome(foreign.id)?.message, "Registration not found");
    assert.deepEqual(body.summary, { updated: 2, skipped: 2, failed: 1 });

    const foreignAfter = await prisma.eventRegistration.findUniqueOrThrow({ where: { id: foreign.id } });
    assert.equal(foreignAfter.status, "PENDING", "another organizer's registration must never change");

    // Capacity: a fourth pending registration cannot be approved (3 of 3 used) but the batch still succeeds.
    const p3 = await addRegistration(event.id, "Pending Three", "PENDING", suffix);
    const full = await post(organizer.token, { eventId: event.id, status: "CONFIRMED", ids: [p3.id] });
    assert.equal(full.status, 200);
    const fullBody = await full.json() as { results: Array<{ outcome: string; message?: string }>; summary: { failed: number } };
    assert.equal(fullBody.results[0].outcome, "failed");
    assert.match(fullBody.results[0].message ?? "", /capacity/i);
    assert.equal(fullBody.summary.failed, 1);
    assert.equal((await prisma.eventRegistration.findUniqueOrThrow({ where: { id: p3.id } })).status, "PENDING");

    // Cancel a mix; cancelling frees the slot and records the reason.
    const cancel = await post(organizer.token, {
      eventId: event.id,
      status: "CANCELLED",
      cancellationReason: "Event reshuffled",
      ids: [p1.id, cancelled.id],
    });
    assert.equal(cancel.status, 200);
    const cancelBody = await cancel.json() as { summary: { updated: number; skipped: number } };
    assert.deepEqual(cancelBody.summary, { updated: 1, skipped: 1, failed: 0 });
    const p1After = await prisma.eventRegistration.findUniqueOrThrow({ where: { id: p1.id } });
    assert.equal(p1After.status, "CANCELLED");
    assert.equal(p1After.cancellationReason, "Event reshuffled");

    // Now there is room for p3.
    const retry = await post(organizer.token, { eventId: event.id, status: "CONFIRMED", ids: [p3.id] });
    assert.equal(((await retry.json()) as { summary: { updated: number } }).summary.updated, 1);

    // Authorization and validation.
    assert.equal((await post(other.token, { eventId: event.id, status: "CONFIRMED", ids: [p2.id] })).status, 404);
    assert.ok([401, 403].includes((await post(visitor.token, { eventId: event.id, status: "CONFIRMED", ids: [p2.id] })).status));
    const noAuth = await fetch(`${baseUrl}/api/organizer/registrations/bulk-status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventId: event.id, status: "CONFIRMED", ids: [p2.id] }),
    });
    assert.equal(noAuth.status, 401);
    assert.equal((await post(organizer.token, { eventId: event.id, status: "CONFIRMED", ids: [] })).status, 400);
    assert.equal((await post(organizer.token, { eventId: event.id, status: "PENDING", ids: [p2.id] })).status, 400);
    assert.equal((await post(organizer.token, { eventId: event.id, status: "CONFIRMED", ids: ["nope"] })).status, 400);
    const tooMany = Array.from({ length: 101 }, () => crypto.randomUUID());
    assert.equal((await post(organizer.token, { eventId: event.id, status: "CONFIRMED", ids: tooMany })).status, 400);

    const audit = await prisma.auditLog.findFirst({ where: { action: "eventRegistration.bulkStatusUpdated", entityId: event.id } });
    assert.ok(audit, "bulk changes must be audited");
    const confirmedAudits = await prisma.auditLog.count({ where: { action: "eventRegistration.confirmed", entityId: p1.id } });
    assert.equal(confirmedAudits, 1, "each row keeps its own audit entry");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
