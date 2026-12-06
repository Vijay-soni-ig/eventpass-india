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
    body: JSON.stringify({ email, password: "ValidPassword!123", fullName: `Note ${userType}`, userType }),
  });
  assert.equal(response.status, 201);
  return await response.json() as { token: string; user: { id: string } };
}

test("organizers keep a private note per registration that visitors never see", async () => {
  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://localhost:${address.port}`;
  const suffix = Date.now();

  try {
    const organizer = await signup(baseUrl, `note-org-${suffix}@example.com`, "organizer");
    const other = await signup(baseUrl, `note-other-${suffix}@example.com`, "organizer");
    const visitorEmail = `note-visitor-${suffix}@example.com`;
    const visitor = await signup(baseUrl, visitorEmail, "visitor");
    const membership = await prisma.organizerMembership.findFirstOrThrow({ where: { userId: organizer.user.id, status: "active" } });
    const event = await prisma.event.create({
      data: {
        organizerId: membership.organizerId, ownerId: organizer.user.id, title: `Note Expo ${suffix}`,
        eventType: "CONFERENCE", status: "PUBLISHED", visibility: "public",
        startDate: new Date("2030-03-01"), endDate: new Date("2030-03-02"),
        moduleEnablements: { create: [{ moduleType: "REGISTRATION", enabled: true }] },
      },
    });
    const registration = await prisma.eventRegistration.create({
      data: { eventId: event.id, userId: visitor.user.id, fullName: "Noted Visitor", email: visitorEmail, consentAccepted: true, status: "CONFIRMED" },
    });

    const auth = (token: string) => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `note-${token.slice(-12)}` });
    const put = (token: string, id: string, body: unknown) => fetch(`${baseUrl}/api/organizer/registrations/${id}/note`, { method: "PUT", headers: auth(token), body: JSON.stringify(body) });
    const list = async () => {
      const r = await fetch(`${baseUrl}/api/organizer/registrations?eventId=${event.id}`, { headers: auth(organizer.token) });
      return (await r.json() as { registrations: Array<{ id: string; organizerNote: { note: string } | null }> }).registrations.find((x) => x.id === registration.id)!;
    };

    assert.equal((await list()).organizerNote, null);

    const saved = await put(organizer.token, registration.id, { note: "  VIP guest, seat near stage  " });
    assert.equal(saved.status, 200);
    assert.equal(((await saved.json()) as { note: string }).note, "VIP guest, seat near stage", "note is trimmed");
    assert.equal((await list()).organizerNote?.note, "VIP guest, seat near stage");

    await put(organizer.token, registration.id, { note: "Updated note" });
    assert.equal((await list()).organizerNote?.note, "Updated note");
    assert.equal(await prisma.eventRegistrationNote.count({ where: { registrationId: registration.id } }), 1, "one note per registration");

    const csv = await (await fetch(`${baseUrl}/api/organizer/registrations/export?eventId=${event.id}`, { headers: auth(organizer.token) })).text();
    assert.ok(csv.includes('"Organizer Note"') && csv.includes('"Updated note"'), "the export carries the note");

    // The visitor's own endpoints never expose it.
    const mine = await (await fetch(`${baseUrl}/api/registrations/mine`, { headers: auth(visitor.token) })).text();
    assert.ok(!mine.includes("Updated note") && !mine.includes("organizerNote"));

    // Authorization and validation.
    assert.equal((await put(other.token, registration.id, { note: "Intruder" })).status, 404);
    assert.ok([401, 403].includes((await put(visitor.token, registration.id, { note: "Self note" })).status));
    assert.equal((await fetch(`${baseUrl}/api/organizer/registrations/${registration.id}/note`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ note: "x" }) })).status, 401);
    assert.equal((await put(organizer.token, registration.id, { note: "x".repeat(1001) })).status, 400);
    assert.equal((await put(organizer.token, "00000000-0000-4000-8000-000000000000", { note: "x" })).status, 404);
    assert.equal((await list()).organizerNote?.note, "Updated note", "failed attempts change nothing");

    // An empty note removes it.
    assert.equal((await put(organizer.token, registration.id, { note: "   " })).status, 200);
    assert.equal((await list()).organizerNote, null);

    assert.ok(await prisma.auditLog.findFirst({ where: { action: "eventRegistration.noteUpdated", entityId: registration.id } }));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
