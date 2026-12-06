import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { app } from "../src/app";
import { nextRunAfter, runDueRegistrationReports } from "../src/lib/registrationReports";

after(async () => {
  await prisma.$disconnect();
});

async function signup(baseUrl: string, email: string, userType: "organizer" | "visitor") {
  const response = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": email },
    body: JSON.stringify({ email, password: "ValidPassword!123", fullName: `Report ${userType}`, userType }),
  });
  assert.equal(response.status, 201);
  return await response.json() as { token: string; user: { id: string } };
}

async function makeEvent(userId: string, title: string, startDate = "2027-03-01", endDate = "2027-03-02") {
  const membership = await prisma.organizerMembership.findFirstOrThrow({ where: { userId, status: "active" } });
  return prisma.event.create({
    data: {
      organizerId: membership.organizerId,
      ownerId: userId,
      title,
      eventType: "CONFERENCE",
      status: "PUBLISHED",
      visibility: "public",
      startDate: new Date(startDate),
      endDate: new Date(endDate),
      moduleEnablements: { create: [{ moduleType: "REGISTRATION", enabled: true }] },
    },
  });
}

test("nextRunAfter picks the next 08:00 IST slot, or the next Monday for weekly", () => {
  // Wed 2026-12-09 01:00 UTC is before 02:30 UTC, so today's slot.
  assert.equal(nextRunAfter(new Date("2026-12-09T01:00:00Z"), "DAILY").toISOString(), "2026-12-09T02:30:00.000Z");
  // After today's slot, tomorrow.
  assert.equal(nextRunAfter(new Date("2026-12-09T03:00:00Z"), "DAILY").toISOString(), "2026-12-10T02:30:00.000Z");
  // Exactly on the slot is not "after".
  assert.equal(nextRunAfter(new Date("2026-12-09T02:30:00Z"), "DAILY").toISOString(), "2026-12-10T02:30:00.000Z");
  // Weekly lands on a Monday (2026-12-14).
  const weekly = nextRunAfter(new Date("2026-12-09T03:00:00Z"), "WEEKLY");
  assert.equal(weekly.toISOString(), "2026-12-14T02:30:00.000Z");
  assert.equal(weekly.getUTCDay(), 1);
});

test("organizers schedule emailed registration reports for their own account only", async () => {
  process.env.NOTIFICATION_EMAIL_PROVIDER = "mock";
  delete process.env.RESEND_API_KEY;
  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://localhost:${address.port}`;
  const suffix = Date.now();

  try {
    const organizer = await signup(baseUrl, `report-org-${suffix}@example.com`, "organizer");
    const other = await signup(baseUrl, `report-other-${suffix}@example.com`, "organizer");
    const visitor = await signup(baseUrl, `report-visitor-${suffix}@example.com`, "visitor");
    const event = await makeEvent(organizer.user.id, `Report Expo ${suffix}`);
    const endedEvent = await makeEvent(organizer.user.id, `Old Expo ${suffix}`, "2020-01-01", "2020-01-02");
    await prisma.eventRegistration.create({ data: { eventId: event.id, fullName: "Pat", email: `pat-${suffix}@example.com`, consentAccepted: true, status: "CONFIRMED" } });

    const call = (token: string, path: string, method = "GET", body?: unknown) =>
      fetch(`${baseUrl}/api/organizer/registrations/report-schedule/${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `rep-${token.slice(-10)}-${method}` },
        body: body === undefined ? undefined : JSON.stringify(body),
      });

    // Nothing scheduled yet.
    assert.equal(((await (await call(organizer.token, event.id)).json()) as { schedule: unknown }).schedule, null);

    // Create.
    const put = await call(organizer.token, event.id, "PUT", { frequency: "WEEKLY" });
    assert.equal(put.status, 200);
    const created = ((await put.json()) as { schedule: { frequency: string; enabled: boolean; nextRunAt: string } }).schedule;
    assert.equal(created.frequency, "WEEKLY");
    assert.equal(created.enabled, true);
    assert.equal(new Date(created.nextRunAt).getUTCDay(), 1);
    const row = await prisma.eventRegistrationReportSchedule.findFirstOrThrow({ where: { eventId: event.id } });
    assert.equal(row.userId, organizer.user.id, "reports are tied to the organizer's own account");

    // Update is idempotent per user+event.
    assert.equal((await call(organizer.token, event.id, "PUT", { frequency: "DAILY" })).status, 200);
    assert.equal(await prisma.eventRegistrationReportSchedule.count({ where: { eventId: event.id } }), 1);

    // Validation, tenant isolation, roles, ended events.
    assert.equal((await call(organizer.token, event.id, "PUT", { frequency: "HOURLY" })).status, 400);
    assert.equal((await call(other.token, event.id, "PUT", { frequency: "DAILY" })).status, 404);
    assert.equal((await call(other.token, event.id)).status, 404);
    assert.ok([401, 403].includes((await call(visitor.token, event.id, "PUT", { frequency: "DAILY" })).status));
    assert.equal((await fetch(`${baseUrl}/api/organizer/registrations/report-schedule/${event.id}`)).status, 401);
    assert.equal((await call(organizer.token, endedEvent.id, "PUT", { frequency: "DAILY" })).status, 409);

    // Send now emails the owner and records it.
    const sendNow = await call(organizer.token, `${event.id}/send-now`, "POST");
    assert.equal(sendNow.status, 200);
    assert.equal(((await sendNow.json()) as { count: number }).count, 1);
    const afterSend = await prisma.eventRegistrationReportSchedule.findUniqueOrThrow({ where: { id: row.id } });
    assert.ok(afterSend.lastSentAt);
    assert.ok(await prisma.auditLog.findFirst({ where: { action: "eventRegistration.reportEmailed", entityId: event.id } }));
    assert.equal((await call(other.token, `${event.id}/send-now`, "POST")).status, 404);

    // The runner sends only schedules that are due, and moves them to the next slot.
    await prisma.eventRegistrationReportSchedule.update({ where: { id: row.id }, data: { nextRunAt: new Date(Date.now() - 1000), lastSentAt: null } });
    const run = await runDueRegistrationReports(new Date(), 500);
    assert.ok(run.sent >= 1);
    const afterRun = await prisma.eventRegistrationReportSchedule.findUniqueOrThrow({ where: { id: row.id } });
    assert.ok(afterRun.lastSentAt, "a due schedule was sent");
    assert.ok(afterRun.nextRunAt.getTime() > Date.now(), "and moved to its next slot");

    // Losing access switches the schedule off instead of emailing the data.
    await prisma.organizerMembership.updateMany({ where: { userId: organizer.user.id }, data: { status: "invited" } });
    await prisma.eventRegistrationReportSchedule.update({ where: { id: row.id }, data: { nextRunAt: new Date(Date.now() - 1000), lastSentAt: null } });
    await runDueRegistrationReports(new Date(), 500);
    const revoked = await prisma.eventRegistrationReportSchedule.findUniqueOrThrow({ where: { id: row.id } });
    assert.equal(revoked.enabled, false);
    assert.equal(revoked.lastSentAt, null);
    assert.match(revoked.lastError ?? "", /access/i);
    await prisma.organizerMembership.updateMany({ where: { userId: organizer.user.id }, data: { status: "active" } });

    // Remove.
    assert.equal((await call(organizer.token, event.id, "DELETE")).status, 200);
    assert.equal(await prisma.eventRegistrationReportSchedule.count({ where: { eventId: event.id } }), 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    delete process.env.NOTIFICATION_EMAIL_PROVIDER;
  }
});
