import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { login } from "./helpers/entitlementFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
before(async () => { ({ baseUrl, stop } = await startTestServer()); await prisma.sitePage.deleteMany({}); await prisma.sitePageRevision.deleteMany({}); });
after(async () => { try { await prisma.sitePage.deleteMany({}); await prisma.sitePageRevision.deleteMany({}); } finally { await stop(); } });

const h = (t: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${t}` });
const text = ("## Terms\n\n" + "These are the terms written by the admin. ".repeat(6)).trim();

test("legal page text: public shows built-in until saved, save keeps revisions, reset brings built-in back", async () => {
  const admin = await login(baseUrl, "platform.admin@eventpass.test");
  const visitor = await login(baseUrl, "visitor01@eventpass.test");
  const pub = async () => (await (await fetch(`${baseUrl}/api/public/site-pages/terms`)).json()) as { body: string | null };

  assert.equal((await pub()).body, null, "built-in text by default");
  assert.equal((await fetch(`${baseUrl}/api/public/site-pages/about`)).status, 404, "only legal pages are editable");
  assert.equal((await fetch(`${baseUrl}/api/platform/site-pages/terms`, { method: "PUT", headers: h(visitor), body: JSON.stringify({ body: text, note: "visitor tries" }) })).status, 403);

  const put = (body: unknown) => fetch(`${baseUrl}/api/platform/site-pages/terms`, { method: "PUT", headers: h(admin), body: JSON.stringify(body) });
  assert.equal((await put({ body: "too short", note: "short text" })).status, 400);
  assert.equal((await put({ body: text, note: "no" })).status, 400, "a note is required");
  assert.equal((await put({ body: text, note: "First version of the terms" })).status, 200);
  assert.equal((await pub()).body, text);
  assert.equal((await put({ body: text + " Added a line.", note: "Added a line" })).status, 200);

  const detail = await (await fetch(`${baseUrl}/api/platform/site-pages/terms`, { headers: h(admin) })).json() as { revisions: unknown[] };
  assert.equal(detail.revisions.length, 2);

  assert.equal((await fetch(`${baseUrl}/api/platform/site-pages/terms/reset`, { method: "POST", headers: h(admin), body: JSON.stringify({ note: "Go back to built-in" }) })).status, 200);
  assert.equal((await pub()).body, null);
  assert.equal(await prisma.sitePageRevision.count({ where: { slug: "terms" } }), 3, "the reset keeps the last text as a revision");
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "platform.site_page_saved", entityId: "terms" } }));
});

test("admin can fix or archive a venue with a reason, and it is audited", async () => {
  const admin = await login(baseUrl, "platform.admin@eventpass.test");
  const organizer = await prisma.organizer.findFirstOrThrow({ select: { id: true } });
  const venue = await prisma.venue.create({ data: { organizerId: organizer.id, name: `Admin edit test ${Date.now()}`, city: "Delhi" } });
  try {
  const patch = (body: unknown) => fetch(`${baseUrl}/api/platform/venues/${venue.id}`, { method: "PATCH", headers: h(admin), body: JSON.stringify(body) });
  assert.equal((await patch({ city: "Pune" })).status, 400, "reason required");
  assert.equal((await patch({ reason: "just checking" })).status, 400, "nothing to change");
  const ok = await patch({ city: "Pune", reason: "City was entered wrongly" });
  assert.equal(ok.status, 200, await ok.clone().text());
  assert.equal((await prisma.venue.findUniqueOrThrow({ where: { id: venue.id } })).city, "Pune");
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "platform.venue_updated", entityId: venue.id } }));
  const archived = await patch({ status: "archived", reason: "Duplicate of another venue" });
  assert.equal(archived.status, 200);
  assert.ok((await prisma.venue.findUniqueOrThrow({ where: { id: venue.id } })).archivedAt, "archiving sets the archive date");
  } finally {
    await prisma.auditLog.deleteMany({ where: { entityId: venue.id } });
    await prisma.venue.delete({ where: { id: venue.id } });
  }
});
