import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

// The profile page reads and saves the same organizer. A person who scans at
// one organizer and owns another used to be shown the first and, on save,
// have that form written over the second.

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await prisma.auditLog.deleteMany({ where: { entityId: { in: organizerIds } } });
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

const json = (token: string) => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" });
const getProfile = async (token: string) => {
  const res = await fetch(`${baseUrl}/api/organizer/profile`, { headers: json(token) });
  assert.equal(res.status, 200);
  return (await res.json()) as { organizer: { id: string; name: string; gst: string | null } | null; canManage: boolean };
};
const put = (token: string, body: unknown) => fetch(`${baseUrl}/api/organizer/profile`, { method: "PUT", headers: json(token), body: JSON.stringify(body) });

test("someone who scans at one organizer and owns another sees and saves the one they own", async () => {
  const other = await bootstrapOrganizer(baseUrl, "one-org-other", ts);
  const owner = await bootstrapOrganizer(baseUrl, "one-org-own", ts);
  organizerIds.push(other.organizerId, owner.organizerId);
  // The scanner membership is the older one, so "first membership" would pick the other organizer.
  await prisma.organizerMembership.create({
    data: { organizerId: other.organizerId, userId: owner.userId, invitedEmail: owner.email, role: "scanner", status: "active", createdAt: new Date("2020-01-01T00:00:00Z") },
  });
  await prisma.organizer.update({ where: { id: other.organizerId }, data: { gst: "29ABCDE1234F1Z5" } });
  const otherBefore = await prisma.organizer.findUniqueOrThrow({ where: { id: other.organizerId } });

  const shown = await getProfile(owner.token);
  assert.equal(shown.organizer?.id, owner.organizerId);
  assert.equal(shown.canManage, true);

  const saved = await put(owner.token, { name: `Own organizer ${ts}` });
  assert.equal(saved.status, 200, await saved.clone().text());
  assert.equal((await prisma.organizer.findUniqueOrThrow({ where: { id: owner.organizerId } })).name, `Own organizer ${ts}`);
  assert.deepEqual(await prisma.organizer.findUniqueOrThrow({ where: { id: other.organizerId } }), otherBefore, "the other organizer is untouched");
});

test("a scanner-only member sees their organizer read-only, without bank or tax details", async () => {
  const org = await bootstrapOrganizer(baseUrl, "one-org-scan", ts);
  organizerIds.push(org.organizerId);
  await prisma.organizer.update({ where: { id: org.organizerId }, data: { gst: "29ABCDE1234F1Z5" } });
  await prisma.organizerMembership.updateMany({ where: { userId: org.userId }, data: { role: "scanner" } });

  const shown = await getProfile(org.token);
  assert.equal(shown.organizer?.id, org.organizerId);
  assert.equal(shown.canManage, false);
  assert.equal(shown.organizer?.gst, null);
  assert.equal((await put(org.token, { name: "Scanner rename" })).status, 403);
});

test("the profile cannot be made public without a public URL", async () => {
  const org = await bootstrapOrganizer(baseUrl, "one-org-slug", ts);
  organizerIds.push(org.organizerId);
  await prisma.organizer.update({ where: { id: org.organizerId }, data: { slug: null, publicProfileEnabled: false } });

  const refused = await put(org.token, { publicProfileEnabled: true, slug: "" });
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /public URL/);

  assert.equal((await put(org.token, { publicProfileEnabled: true, slug: `one-org-${ts}` })).status, 200);
  // Once a slug is saved, later saves that leave it blank keep it and stay public.
  assert.equal((await put(org.token, { publicProfileEnabled: true, slug: "", description: "Hello" })).status, 200);
  const after = await prisma.organizer.findUniqueOrThrow({ where: { id: org.organizerId } });
  assert.equal(after.slug, `one-org-${ts}`);
  assert.equal(after.publicProfileEnabled, true);
});
