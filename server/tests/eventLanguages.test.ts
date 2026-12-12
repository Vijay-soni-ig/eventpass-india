import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

// Event languages: a list platform admins manage; organizers mark events with several; visitors filter.
const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const userIds: string[] = [];
const languageIds: string[] = [];
const eventIds: string[] = [];
let adminToken: string;
let organizerToken: string;

async function signup(label: string, userType: "visitor" | "exhibitor") {
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `event-languages-${label}` },
    body: JSON.stringify({ email: `evtlang-${label}-${ts}@example.com`, password: "TestPassword123!", fullName: `EvtLang ${label}`, userType }),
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
  const organizer = await signup("organizer", "exhibitor");
  organizerToken = organizer.token;
  // Creating an exhibition is how a new account becomes an organizer owner.
  const boot = await call(organizerToken, "POST", "/api/exhibitions", { name: `EvtLang bootstrap ${ts}`, status: "draft", visibility: "public", ticketTypes: [], stalls: [] });
  assert.equal(boot.status, 201, JSON.stringify(boot.body));
});

after(async () => {
  try {
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.eventLanguage.deleteMany({ where: { id: { in: languageIds } } });
    await prisma.exhibition.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } finally {
    await stop();
  }
});

async function createLanguage(name: string) {
  const res = await call(adminToken, "POST", "/api/platform/event-languages", { name: `${name} ${ts}` });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  languageIds.push(res.body.language.id);
  return res.body.language as { id: string; name: string; slug: string };
}

test("platform admins create, rename and archive languages; names are unique; others cannot", async () => {
  const sindhi = await createLanguage("Sindhi");
  assert.equal(sindhi.slug, `sindhi-${ts}`);

  const duplicate = await call(adminToken, "POST", "/api/platform/event-languages", { name: `SINDHI ${ts}` });
  assert.equal(duplicate.status, 409);

  const renamed = await call(adminToken, "PATCH", `/api/platform/event-languages/${sindhi.id}`, { name: `Sindhi (Arabic) ${ts}`, sortOrder: 5 });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
  assert.equal(renamed.body.language.name, `Sindhi (Arabic) ${ts}`);

  const list = await call(adminToken, "GET", `/api/platform/event-languages?search=${ts}`);
  assert.equal(list.status, 200);
  assert.equal(list.body.languages.find((l: { id: string }) => l.id === sindhi.id)?.eventCount, 0);

  const archived = await call(adminToken, "DELETE", `/api/platform/event-languages/${sindhi.id}`);
  assert.equal(archived.status, 204);
  assert.equal((await prisma.eventLanguage.findUniqueOrThrow({ where: { id: sindhi.id } })).active, false);

  // Not a platform admin: no access.
  assert.equal((await call(organizerToken, "GET", "/api/platform/event-languages")).status, 403);
  assert.equal((await call(null, "POST", "/api/platform/event-languages", { name: "Nope" })).status, 401);
});

test("the starter languages are seeded, and organizers read only active ones", async () => {
  const res = await call(organizerToken, "GET", "/api/event-languages");
  assert.equal(res.status, 200);
  const names = res.body.languages.map((l: { name: string }) => l.name);
  for (const name of ["English", "Hindi", "Tamil", "Bengali"]) assert.ok(names.includes(name), `${name} is seeded`);
  assert.ok(!names.includes(`Sindhi (Arabic) ${ts}`), "archived languages are not offered");
});

test("organizers set several languages on an event; archived and unknown ones are refused, kept ones stay valid", async () => {
  const kannada = await createLanguage("Kannada test");
  const tulu = await createLanguage("Tulu");
  const konkani = await createLanguage("Konkani");

  const created = await call(organizerToken, "POST", "/api/events", { eventType: "CONCERT", title: `EvtLang show ${ts}`, status: "DRAFT", visibility: "public", languageIds: [kannada.id, tulu.id, kannada.id] });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  eventIds.push(created.body.event.id);
  const id = created.body.event.id;
  assert.deepEqual(created.body.event.languages.map((l: { id: string }) => l.id).sort(), [kannada.id, tulu.id].sort());

  const unknown = await call(organizerToken, "PATCH", `/api/events/${id}`, { languageIds: ["no-such-language"] });
  assert.equal(unknown.status, 400);

  // Archived after it was set: the event keeps it and can still be saved with it.
  await call(adminToken, "DELETE", `/api/platform/event-languages/${tulu.id}`);
  const kept = await call(organizerToken, "PATCH", `/api/events/${id}`, { languageIds: [tulu.id, konkani.id] });
  assert.equal(kept.status, 200, JSON.stringify(kept.body));
  assert.deepEqual(kept.body.event.languages.map((l: { id: string }) => l.id).sort(), [tulu.id, konkani.id].sort());

  // But an archived language cannot be added to an event that did not have it.
  const other = await call(organizerToken, "POST", "/api/events", { eventType: "CONCERT", title: `EvtLang other ${ts}`, status: "DRAFT", visibility: "public", languageIds: [tulu.id] });
  assert.equal(other.status, 400);

  const cleared = await call(organizerToken, "PATCH", `/api/events/${id}`, { languageIds: [] });
  assert.equal(cleared.status, 200);
  assert.deepEqual(cleared.body.event.languages, []);
});

test("public: the language list, the language filter, and languages on list and detail", async () => {
  const marwari = await createLanguage("Marwari");
  const bhojpuri = await createLanguage("Bhojpuri");

  const publicList = await call(null, "GET", "/api/public/event-languages");
  assert.equal(publicList.status, 200);
  assert.ok(publicList.body.languages.some((l: { id: string }) => l.id === marwari.id));

  const user = await prisma.user.findFirstOrThrow({ where: { email: `evtlang-organizer-${ts}@example.com` }, select: { id: true } });
  const membership = await prisma.organizerMembership.findFirstOrThrow({ where: { userId: user.id }, select: { organizerId: true } });
  const city = `LangCity${ts}`;
  const publish = async (title: string, ids: string[]) => {
    const event = await prisma.event.create({
      data: {
        organizerId: membership.organizerId, ownerId: user.id, title, eventType: "CONCERT", status: "PUBLISHED", visibility: "public",
        startDate: new Date(Date.now() + 20 * 86400000), endDate: new Date(Date.now() + 21 * 86400000), city,
        languages: { connect: ids.map((id) => ({ id })) },
      },
      select: { id: true },
    });
    eventIds.push(event.id);
    return event.id;
  };
  const both = await publish(`Both ${ts}`, [marwari.id, bhojpuri.id]);
  const onlyBhojpuri = await publish(`Bhojpuri only ${ts}`, [bhojpuri.id]);
  await publish(`No language ${ts}`, []);

  const filtered = await call(null, "GET", `/api/public/events?city=${city}&languageId=${marwari.id}`);
  assert.deepEqual(filtered.body.events.map((e: { id: string }) => e.id), [both]);
  const bhojpuriEvents = await call(null, "GET", `/api/public/events?city=${city}&languageId=${bhojpuri.id}`);
  assert.deepEqual(bhojpuriEvents.body.events.map((e: { id: string }) => e.id).sort(), [both, onlyBhojpuri].sort());
  assert.deepEqual(filtered.body.events[0].languages.map((l: { id: string }) => l.id).sort(), [marwari.id, bhojpuri.id].sort());

  const detail = await call(null, "GET", `/api/public/events/${onlyBhojpuri}`);
  assert.deepEqual(detail.body.event.languages.map((l: { name: string }) => l.name), [`Bhojpuri ${ts}`]);
});
