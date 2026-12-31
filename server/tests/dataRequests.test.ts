// DPDP: data export, erasure request and super-admin completion.
import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const email = `dpdp-${ts}@example.com`;
let userId = "";
let token = "";
let adminToken = "";
let organizerId = "";
let eventIds: string[] = [];
let linkedRegistrationId = "";
let guestRegistrationId = "";
let bystanderRegistrationId = "";

const call = (path: string, init: RequestInit & { auth?: string } = {}) =>
  fetch(`${baseUrl}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init.auth ? { Authorization: `Bearer ${init.auth}` } : {}), "X-Test-Rate-Limit-Key": `dpdp-${ts}` },
  });

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const signup = await call("/api/auth/signup", { method: "POST", body: JSON.stringify({ email, password: "TestPassword123!", fullName: "Data Person", userType: "visitor", phone: "9999900000" }) });
  assert.equal(signup.status, 201);
  const body = await signup.json();
  token = body.token;
  userId = (await prisma.user.findUniqueOrThrow({ where: { email } })).id;
  const login = await call("/api/auth/login", { method: "POST", body: JSON.stringify({ email: "platform.admin@eventpass.test", password: "DevPassword123!" }) });
  adminToken = (await login.json()).token;
  assert.ok(adminToken, "seeded platform admin must log in");

  // Event registrations: one made while signed in, one as a guest with the same email, and one
  // belonging to somebody else that erasure must leave alone.
  const organizer = await prisma.organizer.create({ data: { name: `DPDP Org ${ts}` } });
  organizerId = organizer.id;
  const makeEvent = (title: string) => prisma.event.create({
    data: { organizerId, ownerId: userId, title, eventType: "CONFERENCE", status: "PUBLISHED", visibility: "public", startDate: new Date("2030-03-01"), endDate: new Date("2030-03-02") },
  });
  const [eventA, eventB] = await Promise.all([makeEvent(`DPDP A ${ts}`), makeEvent(`DPDP B ${ts}`)]);
  eventIds = [eventA.id, eventB.id];
  linkedRegistrationId = (await prisma.eventRegistration.create({
    data: { eventId: eventA.id, userId, fullName: "Data Person", email, phone: "9999900000", companyName: "Acme", consentAccepted: true, status: "CONFIRMED", metadata: { note: "vip" } },
  })).id;
  guestRegistrationId = (await prisma.eventRegistration.create({
    data: { eventId: eventB.id, fullName: "Data Person", email: email.toUpperCase(), consentAccepted: true, status: "CONFIRMED" },
  })).id;
  await prisma.eventRegistrationNote.create({ data: { registrationId: linkedRegistrationId, note: "Prefers aisle seat" } });
  bystanderRegistrationId = (await prisma.eventRegistration.create({
    data: { eventId: eventB.id, fullName: "Someone Else", email: `bystander-${ts}@example.com`, consentAccepted: true, status: "CONFIRMED" },
  })).id;
  await prisma.newsletterSubscriber.createMany({
    data: [email, `bystander-${ts}@example.com`].map((address) => ({ email: address, source: "guides", consentText: "Yes" })),
  });
});

after(async () => {
  await prisma.dataRequest.deleteMany({ where: { userId } });
  await prisma.newsletterSubscriber.deleteMany({ where: { email: { in: [email, `bystander-${ts}@example.com`] } } });
  await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
  await prisma.organizer.deleteMany({ where: { id: organizerId } });
  await stop();
});

test("a waiting erasure request can be taken back, and only while it waits", async () => {
  assert.equal((await call("/api/auth/data-requests", { method: "POST", auth: token, body: "{}" })).status, 201);
  assert.equal((await call("/api/auth/data-requests/pending", { method: "DELETE", auth: token })).status, 200);
  assert.equal(await prisma.dataRequest.count({ where: { userId } }), 0);
  assert.equal(await prisma.auditLog.count({ where: { actorUserId: userId, action: "privacy.erasure_withdrawn" } }), 1);
  assert.equal((await call("/api/auth/data-requests/pending", { method: "DELETE", auth: token })).status, 409);
});

test("a signed-in person can download their own data", async () => {
  assert.equal((await call("/api/auth/data-export")).status, 401);
  const r = await call("/api/auth/data-export", { auth: token });
  assert.equal(r.status, 200);
  const data = await r.json();
  assert.equal(data.user.email, email);
  assert.equal(data.user.passwordHash, undefined, "the password hash is never exported");
  assert.ok(Array.isArray(data.eventTicketOrders));
  assert.deepEqual(
    data.eventRegistrations.map((row: { id: string }) => row.id).sort(),
    [linkedRegistrationId, guestRegistrationId].sort(),
    "the export lists my registrations (signed-in and guest) and nobody else's",
  );
  assert.ok(Array.isArray(data.eventTickets));
  assert.equal(data.newsletter?.email, email, "the export includes my sign-up for guides and updates");
  assert.equal(data.consents[0]?.purpose, "TERMS_AND_PRIVACY", "signup records proof of consent");
  assert.ok(data.consents[0].version && data.consents[0].acceptedAt);
});

test("erasure is requested once, completed by a super admin, and anonymises the account", async () => {
  const first = await call("/api/auth/data-requests", { method: "POST", auth: token, body: JSON.stringify({ reason: "Leaving" }) });
  assert.equal(first.status, 201);
  const { request } = await first.json();
  assert.equal((await call("/api/auth/data-requests", { method: "POST", auth: token, body: "{}" })).status, 409);

  // Not an admin: the queue is closed.
  assert.equal((await call("/api/platform/data-requests", { auth: token })).status, 403);
  const list = await call("/api/platform/data-requests?status=PENDING", { auth: adminToken });
  assert.equal(list.status, 200);
  assert.ok((await list.json()).requests.some((item: { id: string }) => item.id === request.id));

  const done = await call(`/api/platform/data-requests/${request.id}/complete`, { method: "POST", auth: adminToken });
  assert.equal(done.status, 200);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  assert.equal(user.email, `erased-${userId}@erased.invalid`);
  assert.equal(user.fullName, "Erased user");
  assert.equal(user.phone, null);
  assert.equal(user.suspended, true);

  for (const id of [linkedRegistrationId, guestRegistrationId]) {
    const registration = await prisma.eventRegistration.findUniqueOrThrow({ where: { id } });
    assert.equal(registration.fullName, "Erased");
    assert.equal(registration.email, `erased-${id}@erased.invalid`);
    assert.equal(registration.phone, null);
    assert.equal(registration.companyName, null);
    assert.equal(registration.metadata, null);
    assert.equal(registration.status, "CONFIRMED", "the organizer's counts are unchanged");
  }
  assert.equal(await prisma.eventRegistrationNote.count({ where: { registrationId: linkedRegistrationId } }), 0, "organizer notes about the person are deleted");
  const bystander = await prisma.eventRegistration.findUniqueOrThrow({ where: { id: bystanderRegistrationId } });
  assert.equal(bystander.fullName, "Someone Else", "other people's registrations are untouched");
  assert.equal(await prisma.newsletterSubscriber.count({ where: { email } }), 0, "the person is taken off the guides and updates list");
  assert.equal(await prisma.newsletterSubscriber.count({ where: { email: `bystander-${ts}@example.com` } }), 1);
  assert.equal((await call(`/api/platform/data-requests/${request.id}/complete`, { method: "POST", auth: adminToken })).status, 409);

  const login = await call("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password: "TestPassword123!" }) });
  assert.notEqual(login.status, 200, "an erased account can no longer sign in");
});

test("an admin can reject a request with a note", async () => {
  const extra = await prisma.user.create({ data: { email: `dpdp-reject-${ts}@example.com`, passwordHash: "x", userType: "visitor" } });
  try {
    const request = await prisma.dataRequest.create({ data: { userId: extra.id } });
    assert.equal((await call(`/api/platform/data-requests/${request.id}/reject`, { method: "POST", auth: adminToken, body: "{}" })).status, 400);
    assert.equal((await call(`/api/platform/data-requests/${request.id}/reject`, { method: "POST", auth: adminToken, body: JSON.stringify({ note: "Open dispute" }) })).status, 200);
    assert.equal((await prisma.dataRequest.findUniqueOrThrow({ where: { id: request.id } })).status, "REJECTED");
  } finally {
    await prisma.dataRequest.deleteMany({ where: { userId: extra.id } });
    await prisma.user.delete({ where: { id: extra.id } });
  }
});
