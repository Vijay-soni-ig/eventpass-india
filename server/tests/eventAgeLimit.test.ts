import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

/**
 * Age limit: the organizer sets an optional minimum age (18 = "18+") on an event,
 * and the public event page receives it with the refund cutoff for its at-a-glance strip.
 */

const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const eventIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
  } catch (error) {
    console.error("eventAgeLimit cleanup failed", error);
  } finally {
    await stop();
  }
});

const auth = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}` });

test("an organizer sets, validates and clears the age limit, and the public page shows it", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "age-limit", ts);
  organizerIds.push(organizer.organizerId);
  const created = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: auth(organizer.token),
    body: JSON.stringify({ eventType: "CONFERENCE", title: `Age limit ${ts}`, status: "DRAFT", visibility: "public", venue: "Hall A", city: "Pune", startDate: "2027-03-01", endDate: "2027-03-02" }),
  });
  const createdBody = await created.json() as { event: { id: string; ageLimit: number | null } };
  assert.equal(created.status, 201, JSON.stringify(createdBody));
  const eventId = createdBody.event.id;
  eventIds.push(eventId);
  assert.equal(createdBody.event.ageLimit, null);

  const patch = (body: unknown, token = organizer.token) => fetch(`${baseUrl}/api/events/${eventId}`, { method: "PATCH", headers: auth(token), body: JSON.stringify(body) });

  // Whole years from 1 to 21 only.
  for (const bad of [0, 22, 16.5, "18"]) {
    const res = await patch({ ageLimit: bad });
    assert.equal(res.status, 400, `ageLimit ${JSON.stringify(bad)}`);
    assert.match((await res.json() as { error: string }).error, /Age limit must be a whole number from 1 to 21/);
  }
  // Another organizer cannot change it.
  const stranger = await bootstrapOrganizer(baseUrl, "age-limit-other", ts);
  organizerIds.push(stranger.organizerId);
  assert.equal((await patch({ ageLimit: 18 }, stranger.token)).status, 404);

  assert.equal((await patch({ ageLimit: 18, refundCutoffHours: 48 })).status, 200);
  assert.equal((await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).ageLimit, 18);
  const own = await (await fetch(`${baseUrl}/api/events/${eventId}`, { headers: auth(organizer.token) })).json() as { event: { ageLimit: number | null } };
  assert.equal(own.event.ageLimit, 18);

  await prisma.event.update({ where: { id: eventId }, data: { status: "PUBLISHED" } });
  const publicEvent = await (await fetch(`${baseUrl}/api/public/events/${eventId}`)).json() as { event: { ageLimit: number | null; refundCutoffHours: number | null } };
  assert.equal(publicEvent.event.ageLimit, 18);
  assert.equal(publicEvent.event.refundCutoffHours, 48);

  // null clears it.
  assert.equal((await patch({ ageLimit: null })).status, 200);
  const cleared = await (await fetch(`${baseUrl}/api/public/events/${eventId}`)).json() as { event: { ageLimit: number | null } };
  assert.equal(cleared.event.ageLimit, null);

  // The database refuses an out-of-range value written around the API.
  await assert.rejects(prisma.event.update({ where: { id: eventId }, data: { ageLimit: 40 } }));
});
