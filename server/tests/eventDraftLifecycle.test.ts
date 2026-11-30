import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

/**
 * Draft lifecycle on the existing Events table (status = DRAFT). No separate
 * draft store: create -> save partial -> resume/edit -> publish -> archive ->
 * restore, with data persisting at every step. Role/permission and transition
 * rules already have broad coverage in eventApi.test.ts; this file covers what
 * is specific to drafts.
 */

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
let tokenA: string;
let tokenB: string;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const a = await bootstrapOrganizer(baseUrl, "draft-a", ts);
  const b = await bootstrapOrganizer(baseUrl, "draft-b", ts);
  organizerIds.push(a.organizerId, b.organizerId);
  tokenA = a.token;
  tokenB = b.token;
});

after(async () => {
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

const api = (token: string | null, method: string, path: string, body?: unknown) =>
  fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
// Test helper: responses are asserted field by field, so a loose shape is intentional here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (res: Response) => (await res.json()) as any;

async function createDraft(title: string, extra: Record<string, unknown> = {}) {
  const res = await api(tokenA, "POST", "/api/events", { eventType: "CONFERENCE", title, ...extra });
  assert.equal(res.status, 201, await res.clone().text());
  return (await json(res)).event as { id: string; status: string };
}

test("a draft can be created with only a title and is persisted as DRAFT", async () => {
  const event = await createDraft("Title-only draft");
  assert.equal(event.status, "DRAFT");

  const row = await prisma.event.findUniqueOrThrow({ where: { id: event.id } });
  assert.equal(row.status, "DRAFT");
  assert.equal(row.title, "Title-only draft");
  assert.equal(row.startDate, null);
  assert.equal(row.endDate, null);
  assert.equal(row.venue, null);
  assert.equal(row.city, null);
  assert.equal(row.archivedAt, null);
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "event.created", entityId: event.id } }), "creation is audit-logged");
});

test("saving partial progress persists every field and never wipes the others", async () => {
  const event = await createDraft("Partial progress");

  const first = await api(tokenA, "PATCH", `/api/events/${event.id}`, { description: "About the day", city: "Pune", visibility: "private" });
  assert.equal(first.status, 200, await first.clone().text());
  const second = await api(tokenA, "PATCH", `/api/events/${event.id}`, { venue: "Hall 4", startDate: "2027-03-10" });
  assert.equal(second.status, 200, await second.clone().text());

  // Re-read as the organizer would when resuming the draft.
  const reloaded = (await json(await api(tokenA, "GET", `/api/events/${event.id}`))).event;
  assert.equal(reloaded.status, "DRAFT");
  assert.equal(reloaded.title, "Partial progress");
  assert.equal(reloaded.description, "About the day");
  assert.equal(reloaded.city, "Pune");
  assert.equal(reloaded.venue, "Hall 4");
  assert.equal(reloaded.visibility, "private");
  assert.equal(new Date(reloaded.startDate).toISOString().slice(0, 10), "2027-03-10");
  assert.equal(reloaded.endDate, null);

  const row = await prisma.event.findUniqueOrThrow({ where: { id: event.id } });
  assert.equal(row.city, "Pune");
  assert.equal(row.venue, "Hall 4");
});

test("a draft is invisible to the public and to anonymous callers", async () => {
  const event = await createDraft("Hidden draft", { city: "Delhi", venue: "Somewhere", startDate: "2027-04-01", endDate: "2027-04-02" });

  assert.equal((await fetch(`${baseUrl}/api/public/events/${event.id}`)).status, 404, "public detail must 404 for a draft");
  const publicSearch = await fetch(`${baseUrl}/api/public/events?q=${encodeURIComponent("Hidden draft")}`);
  assert.equal(publicSearch.status, 200);
  const list = await json(publicSearch);
  assert.ok(!list.events.some((item: { id: string }) => item.id === event.id), "a draft must not appear in public discovery");
  assert.equal((await api(null, "GET", `/api/events/${event.id}`)).status, 401);
});

test("organizer list shows drafts, filtered by status", async () => {
  const event = await createDraft("Listed draft");
  const drafts = await json(await api(tokenA, "GET", "/api/events?status=DRAFT&archived=false&limit=100"));
  assert.ok(drafts.events.some((item: { id: string }) => item.id === event.id));
  const published = await json(await api(tokenA, "GET", "/api/events?status=PUBLISHED&archived=false&limit=100"));
  assert.ok(!published.events.some((item: { id: string }) => item.id === event.id));
});

test("publishing an incomplete draft is refused with exactly what is missing, and changes nothing", async () => {
  const event = await createDraft("Incomplete draft", { city: "Mumbai" });
  const res = await api(tokenA, "POST", `/api/events/${event.id}/publish`);
  assert.equal(res.status, 400);
  const body = await json(res);
  assert.deepEqual([...body.missing].sort(), ["end date", "start date", "venue"]);
  assert.equal((await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).status, "DRAFT");
});

test("a draft's dates can be cleared; a published event's dates cannot", async () => {
  const event = await createDraft("Clearable dates", { startDate: "2027-05-01", endDate: "2027-05-02" });

  const cleared = await api(tokenA, "PATCH", `/api/events/${event.id}`, { startDate: null, endDate: null });
  assert.equal(cleared.status, 200, await cleared.clone().text());
  const row = await prisma.event.findUniqueOrThrow({ where: { id: event.id } });
  assert.equal(row.startDate, null, "clearing must actually persist");
  assert.equal(row.endDate, null);

  // Complete it, publish it, then try to clear again.
  const complete = await api(tokenA, "PATCH", `/api/events/${event.id}`, { venue: "Expo Centre", city: "Surat", startDate: "2027-05-01", endDate: "2027-05-02" });
  assert.equal(complete.status, 200);
  assert.equal((await api(tokenA, "POST", `/api/events/${event.id}/publish`)).status, 200);
  const clearPublished = await api(tokenA, "PATCH", `/api/events/${event.id}`, { startDate: null });
  assert.equal(clearPublished.status, 400);
  assert.match((await json(clearPublished)).error, /draft/i);
  assert.ok((await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).startDate, "published dates must be untouched");
});

test("end date before start date is rejected on a draft too", async () => {
  const event = await createDraft("Backwards dates");
  const res = await api(tokenA, "PATCH", `/api/events/${event.id}`, { startDate: "2027-06-10", endDate: "2027-06-01" });
  assert.equal(res.status, 400);
});

test("full path: draft -> complete -> publish makes it public and audit-logged; the data is unchanged", async () => {
  const event = await createDraft("Full path", { description: "Everything persists" });
  await api(tokenA, "PATCH", `/api/events/${event.id}`, { venue: "Convention Hall", city: "Jaipur", startDate: "2027-07-01", endDate: "2027-07-03" });

  const publish = await api(tokenA, "POST", `/api/events/${event.id}/publish`);
  assert.equal(publish.status, 200, await publish.clone().text());
  assert.equal((await json(publish)).event.status, "PUBLISHED");

  const publicRes = await fetch(`${baseUrl}/api/public/events/${event.id}`);
  assert.equal(publicRes.status, 200, "a published event is publicly visible");
  const pub = (await json(publicRes)).event;
  assert.equal(pub.title, "Full path");
  assert.equal(pub.description, "Everything persists");
  assert.equal(pub.city, "Jaipur");

  const audit = await prisma.auditLog.findFirst({ where: { action: "event.published", entityId: event.id } });
  assert.ok(audit, "publishing must be audit-logged");
  assert.equal((audit.metadata as { statusBefore?: string }).statusBefore, "DRAFT");
});

test("archiving a draft hides it everywhere; restoring returns it to DRAFT with its data intact", async () => {
  const event = await createDraft("Archive me", { description: "Keep this", city: "Goa" });

  assert.equal((await api(tokenA, "DELETE", `/api/events/${event.id}`)).status, 204);
  const row = await prisma.event.findUniqueOrThrow({ where: { id: event.id } });
  assert.ok(row.archivedAt, "archive is a soft delete, not a hard delete");

  const active = await json(await api(tokenA, "GET", "/api/events?status=DRAFT&archived=false&limit=100"));
  assert.ok(!active.events.some((item: { id: string }) => item.id === event.id), "archived draft leaves the active list");
  const archived = await json(await api(tokenA, "GET", "/api/events?archived=true&limit=100"));
  assert.ok(archived.events.some((item: { id: string }) => item.id === event.id), "…and appears in the archived list");

  assert.equal((await api(tokenA, "PATCH", `/api/events/${event.id}`, { title: "nope" })).status, 409, "archived drafts cannot be edited");
  assert.equal((await api(tokenA, "POST", `/api/events/${event.id}/publish`)).status, 409, "archived drafts cannot be published");

  const restore = await api(tokenA, "POST", `/api/events/${event.id}/restore`);
  assert.equal(restore.status, 200);
  const restored = await prisma.event.findUniqueOrThrow({ where: { id: event.id } });
  assert.equal(restored.archivedAt, null);
  assert.equal(restored.status, "DRAFT");
  assert.equal(restored.description, "Keep this");
  assert.equal(restored.city, "Goa");

  for (const action of ["event.archived", "event.restored"]) {
    assert.ok(await prisma.auditLog.findFirst({ where: { action, entityId: event.id } }), `${action} must be audit-logged`);
  }
});

test("ownership: another organizer cannot view, edit, publish, archive or restore my draft", async () => {
  const event = await createDraft("Private to A", { city: "Kochi", venue: "Marine Drive", startDate: "2027-08-01", endDate: "2027-08-02" });

  for (const [method, path, body] of [
    ["GET", `/api/events/${event.id}`, undefined],
    ["PATCH", `/api/events/${event.id}`, { title: "hijacked" }],
    ["POST", `/api/events/${event.id}/publish`, undefined],
    ["DELETE", `/api/events/${event.id}`, undefined],
    ["POST", `/api/events/${event.id}/restore`, undefined],
  ] as const) {
    const res = await api(tokenB, method, path, body);
    assert.equal(res.status, 404, `${method} ${path} by another organizer must be 404 (no existence leak), got ${res.status}`);
  }
  const row = await prisma.event.findUniqueOrThrow({ where: { id: event.id } });
  assert.equal(row.title, "Private to A");
  assert.equal(row.status, "DRAFT");
  assert.equal(row.archivedAt, null);

  const listB = await json(await api(tokenB, "GET", "/api/events?limit=100"));
  assert.ok(!listB.events.some((item: { id: string }) => item.id === event.id), "another organizer's list never includes my draft");
});
