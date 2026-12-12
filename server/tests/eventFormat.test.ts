import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

// Event formats (session style: Talk, Workshop...) and where an event happens (in person, online, hybrid).
const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const userIds: string[] = [];
const formatIds: string[] = [];
const eventIds: string[] = [];
let adminToken: string;
let organizerToken: string;

async function signup(label: string, userType: "visitor" | "exhibitor") {
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `event-format-${label}` },
    body: JSON.stringify({ email: `evtfmt-${label}-${ts}@example.com`, password: "TestPassword123!", fullName: `EvtFmt ${label}`, userType }),
  }).then((r) => r.json());
  userIds.push(res.user.id);
  return { token: res.token as string, userId: res.user.id as string };
}

async function call(token: string | null, method: string, path: string, body?: unknown) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const admin = await signup("admin", "visitor");
  await prisma.user.update({ where: { id: admin.userId }, data: { platformRole: "super_admin" } });
  adminToken = admin.token;
  organizerToken = (await signup("organizer", "exhibitor")).token;
  // Creating an exhibition is how a new account becomes an organizer owner.
  const boot = await call(organizerToken, "POST", "/api/exhibitions", { name: `EvtFmt bootstrap ${ts}`, status: "draft", visibility: "public", ticketTypes: [], stalls: [] });
  assert.equal(boot.status, 201, JSON.stringify(boot.body));
});

after(async () => {
  try {
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.eventFormat.deleteMany({ where: { id: { in: formatIds } } });
    await prisma.exhibition.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } finally {
    await stop();
  }
});

async function createFormat(name: string) {
  const res = await call(adminToken, "POST", "/api/platform/event-formats", { name: `${name} ${ts}` });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  formatIds.push(res.body.format.id);
  return res.body.format as { id: string; name: string };
}

async function createEvent(extra: Record<string, unknown>) {
  const res = await call(organizerToken, "POST", "/api/events", { eventType: "CONFERENCE", title: `EvtFmt event ${ts}`, status: "DRAFT", visibility: "public", ...extra });
  if (res.body?.event?.id) eventIds.push(res.body.event.id);
  return res;
}

test("platform admins manage formats; names are unique; others cannot; starters are seeded", async () => {
  const quiz = await createFormat("Quiz night");
  assert.equal((await call(adminToken, "POST", "/api/platform/event-formats", { name: `QUIZ NIGHT ${ts}` })).status, 409);
  const renamed = await call(adminToken, "PATCH", `/api/platform/event-formats/${quiz.id}`, { name: `Quiz evening ${ts}`, sortOrder: 7 });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
  const list = await call(adminToken, "GET", `/api/platform/event-formats?search=${ts}`);
  assert.equal(list.body.formats.find((f: { id: string }) => f.id === quiz.id)?.eventCount, 0);

  const seeded = await call(organizerToken, "GET", "/api/event-formats");
  const names = seeded.body.formats.map((f: { name: string }) => f.name);
  for (const name of ["Workshop", "Performance", "Screening", "Talk or Seminar"]) assert.ok(names.includes(name), `${name} is seeded`);

  assert.equal((await call(adminToken, "DELETE", `/api/platform/event-formats/${quiz.id}`)).status, 204);
  const afterArchive = await call(organizerToken, "GET", "/api/event-formats");
  assert.ok(!afterArchive.body.formats.some((f: { id: string }) => f.id === quiz.id), "archived formats are not offered");

  assert.equal((await call(organizerToken, "GET", "/api/platform/event-formats")).status, 403);
  assert.equal((await call(null, "POST", "/api/platform/event-formats", { name: "Nope" })).status, 401);
});

test("organizers set where an event happens and its format; an online event drops its venue", async () => {
  const workshop = await createFormat("Hands-on");

  const defaults = await createEvent({});
  assert.equal(defaults.status, 201, JSON.stringify(defaults.body));
  assert.equal(defaults.body.event.attendanceMode, "IN_PERSON");
  assert.equal(defaults.body.event.formatId, null);

  const created = await createEvent({ attendanceMode: "HYBRID", formatId: workshop.id });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.event.attendanceMode, "HYBRID");
  assert.equal(created.body.event.format.id, workshop.id);

  assert.equal((await createEvent({ formatId: "no-such-format" })).status, 400);
  assert.equal((await call(organizerToken, "PATCH", `/api/events/${created.body.event.id}`, { attendanceMode: "SOMEWHERE" })).status, 400);

  // A venue the organizer owns is dropped when the event goes online.
  const venue = await call(organizerToken, "POST", "/api/venues", { name: `EvtFmt hall ${ts}`, address: "1 Test Road, Kothrud", city: "Pune", state: "Maharashtra", country: "India" });
  assert.equal(venue.status, 201, JSON.stringify(venue.body));
  {
    const withVenue = await call(organizerToken, "PATCH", `/api/events/${created.body.event.id}`, { venueId: venue.body.venue.id });
    assert.equal(withVenue.status, 200, JSON.stringify(withVenue.body));
    const online = await call(organizerToken, "PATCH", `/api/events/${created.body.event.id}`, { attendanceMode: "ONLINE", venueId: venue.body.venue.id });
    assert.equal(online.status, 200, JSON.stringify(online.body));
    assert.equal(online.body.event.venueId, null);
    await prisma.venue.deleteMany({ where: { id: venue.body.venue.id } });
  }

  // Archived after it was set: the event keeps it and can still be saved; others cannot take it.
  await call(adminToken, "DELETE", `/api/platform/event-formats/${workshop.id}`);
  const kept = await call(organizerToken, "PATCH", `/api/events/${created.body.event.id}`, { formatId: workshop.id, title: `EvtFmt renamed ${ts}` });
  assert.equal(kept.status, 200, JSON.stringify(kept.body));
  assert.equal((await createEvent({ formatId: workshop.id })).status, 400);

  const cleared = await call(organizerToken, "PATCH", `/api/events/${created.body.event.id}`, { formatId: null });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.event.formatId, null);
});

test("publishing: an online event needs no venue or city; in-person and hybrid events still do", async () => {
  const dates = { startDate: "2027-03-10", endDate: "2027-03-10" };
  const online = await createEvent({ attendanceMode: "ONLINE", ...dates });
  const inPerson = await createEvent({ ...dates });
  const hybrid = await createEvent({ attendanceMode: "HYBRID", ...dates });

  const publishInPerson = await call(organizerToken, "POST", `/api/events/${inPerson.body.event.id}/publish`);
  assert.equal(publishInPerson.status, 400, JSON.stringify(publishInPerson.body));
  assert.deepEqual(publishInPerson.body.missing, ["venue", "city"]);
  const publishHybrid = await call(organizerToken, "POST", `/api/events/${hybrid.body.event.id}/publish`);
  assert.equal(publishHybrid.status, 400);
  assert.deepEqual(publishHybrid.body.missing, ["venue", "city"]);

  const publishOnline = await call(organizerToken, "POST", `/api/events/${online.body.event.id}/publish`);
  assert.equal(publishOnline.status, 200, JSON.stringify(publishOnline.body));
  assert.equal(publishOnline.body.event.status, "PUBLISHED");
});

test("public: format list, format and attendance filters, and the new fields on list and detail", async () => {
  const talk = await createFormat("Fireside");
  const publicList = await call(null, "GET", "/api/public/event-formats");
  assert.equal(publicList.status, 200);
  assert.ok(publicList.body.formats.some((f: { id: string }) => f.id === talk.id));

  const user = await prisma.user.findFirstOrThrow({ where: { email: `evtfmt-organizer-${ts}@example.com` }, select: { id: true } });
  const membership = await prisma.organizerMembership.findFirstOrThrow({ where: { userId: user.id }, select: { organizerId: true } });
  const tag = `FmtTag${ts}`;
  const publish = async (title: string, attendanceMode: "IN_PERSON" | "ONLINE" | "HYBRID", formatId: string | null) => {
    const event = await prisma.event.create({
      data: {
        organizerId: membership.organizerId, ownerId: user.id, title: `${tag} ${title}`, eventType: "CONFERENCE", status: "PUBLISHED", visibility: "public",
        startDate: new Date(Date.now() + 20 * 86400000), endDate: new Date(Date.now() + 21 * 86400000), attendanceMode, formatId,
        city: attendanceMode === "ONLINE" ? null : "Pune",
      },
      select: { id: true },
    });
    eventIds.push(event.id);
    return event.id;
  };
  const inPerson = await publish("in person", "IN_PERSON", talk.id);
  const online = await publish("online", "ONLINE", talk.id);
  const hybrid = await publish("hybrid", "HYBRID", null);

  const ids = async (query: string) => ((await call(null, "GET", `/api/public/events?q=${tag}&${query}`)).body.events as Array<{ id: string }>).map((e) => e.id).sort();
  assert.deepEqual(await ids(""), [inPerson, online, hybrid].sort());
  assert.deepEqual(await ids("attendance=online"), [online, hybrid].sort());
  assert.deepEqual(await ids("attendance=in_person"), [inPerson, hybrid].sort());
  assert.deepEqual(await ids(`formatId=${talk.id}`), [inPerson, online].sort());
  assert.deepEqual(await ids(`formatId=${talk.id}&attendance=online`), [online]);
  assert.equal((await call(null, "GET", "/api/public/events?attendance=sideways")).status, 400);

  const detail = await call(null, "GET", `/api/public/events/${online}`);
  assert.equal(detail.body.event.attendanceMode, "ONLINE");
  assert.equal(detail.body.event.format.name, `Fireside ${ts}`);
  const list = await call(null, "GET", `/api/public/events?q=${tag}&formatId=${talk.id}&attendance=online`);
  assert.equal(list.body.events[0].attendanceMode, "ONLINE");
  assert.equal(list.body.events[0].format.id, talk.id);
});
