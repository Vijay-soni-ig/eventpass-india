import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

test("the platform organizer page counts every event that isn't archived, like the Organizers list", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "platform-org-events", ts);
  organizerIds.push(owner.organizerId);
  // A second, standalone event (a conference): not an exhibition, but an event the organizer runs.
  const created = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${owner.token}` },
    body: JSON.stringify({ title: `Conference ${ts}`, eventType: "CONFERENCE", status: "DRAFT" }),
  });
  assert.ok(created.status === 201 || created.status === 200, await created.text());

  const expected = await prisma.event.count({ where: { organizerId: owner.organizerId, archivedAt: null } });
  assert.ok(expected >= 2, "the exhibition's Event and the conference");

  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "platform.admin@eventpass.test", password: "DevPassword123!" }),
  }).then((r) => r.json());
  const res = await fetch(`${baseUrl}/api/platform/organizers/${owner.organizerId}`, { headers: { Authorization: `Bearer ${login.token}` } });
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  assert.equal(body.organizer._count.exhibitions, expected);
  assert.ok(body.organizer._count.memberships >= 1);
});
