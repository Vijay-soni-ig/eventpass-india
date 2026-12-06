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
    body: JSON.stringify({ email, password: "ValidPassword!123", fullName: `Export ${userType}`, userType }),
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

test("organizer can export registrations as a safe, filtered, tenant-scoped CSV", async () => {
  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://localhost:${address.port}`;
  const suffix = Date.now();

  try {
    const organizer = await signup(baseUrl, `export-org-${suffix}@example.com`, "organizer");
    const other = await signup(baseUrl, `export-other-${suffix}@example.com`, "organizer");
    const visitor = await signup(baseUrl, `export-visitor-${suffix}@example.com`, "visitor");
    const event = await makeEvent(organizer.user.id, `Export Expo ${suffix}`);

    await prisma.eventRegistration.createMany({
      data: [
        { eventId: event.id, fullName: "=HYPERLINK(\"http://evil\")", email: `a-${suffix}@example.com`, companyName: "Acme, \"Inc\"", consentAccepted: true, status: "CONFIRMED" },
        { eventId: event.id, fullName: "Bob Pending", email: `b-${suffix}@example.com`, consentAccepted: true, status: "PENDING" },
      ],
    });

    const headers = { Authorization: `Bearer ${organizer.token}` };

    const all = await fetch(`${baseUrl}/api/organizer/registrations/export?eventId=${event.id}`, { headers });
    assert.equal(all.status, 200);
    assert.match(all.headers.get("content-type") ?? "", /text\/csv/);
    assert.match(all.headers.get("content-disposition") ?? "", /attachment; filename="registrations-export-expo-/);
    const bytes = new Uint8Array(await all.arrayBuffer());
    assert.deepEqual(Array.from(bytes.slice(0, 3)), [0xef, 0xbb, 0xbf], "UTF-8 BOM so Excel reads names correctly");
    const text = new TextDecoder("utf-8").decode(bytes);
    assert.ok(text.startsWith('"Name"'));
    assert.equal(text.trim().split("\n").length, 3);
    assert.ok(text.includes("\"'=HYPERLINK("), "formula-like names must be neutralized");
    assert.ok(text.includes("\"Acme, \"\"Inc\"\"\""), "commas and quotes must be escaped");

    const pending = await (await fetch(`${baseUrl}/api/organizer/registrations/export?eventId=${event.id}&status=PENDING`, { headers })).text();
    assert.equal(pending.trim().split("\n").length, 2);
    assert.ok(pending.includes("Bob Pending"));
    assert.ok(!pending.includes("HYPERLINK"));

    const searched = await (await fetch(`${baseUrl}/api/organizer/registrations/export?eventId=${event.id}&search=bob`, { headers })).text();
    assert.equal(searched.trim().split("\n").length, 2);

    const crossTenant = await fetch(`${baseUrl}/api/organizer/registrations/export?eventId=${event.id}`, { headers: { Authorization: `Bearer ${other.token}` } });
    assert.equal(crossTenant.status, 404);

    const asVisitor = await fetch(`${baseUrl}/api/organizer/registrations/export?eventId=${event.id}`, { headers: { Authorization: `Bearer ${visitor.token}` } });
    assert.ok([401, 403].includes(asVisitor.status));

    const noAuth = await fetch(`${baseUrl}/api/organizer/registrations/export?eventId=${event.id}`);
    assert.equal(noAuth.status, 401);

    const badId = await fetch(`${baseUrl}/api/organizer/registrations/export?eventId=nope`, { headers });
    assert.equal(badId.status, 400);

    const audit = await prisma.auditLog.findFirst({ where: { action: "eventRegistration.exported", entityId: event.id } });
    assert.ok(audit, "export must be audited");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
