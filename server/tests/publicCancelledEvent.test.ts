import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { cleanupOrganizers } from "./helpers/entitlementFixtures";

const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
let organizerId = "";
let ownerId = "";
let eventId = "";

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  ownerId = (await prisma.user.create({ data: { email: `cancelled-page-${ts}@example.com`, passwordHash: "x", fullName: "Cancelled Page" } })).id;
  organizerId = (await prisma.organizer.create({ data: { name: `Cancelled Page ${ts}` } })).id;
  eventId = (await prisma.event.create({
    data: { organizerId, ownerId, title: `Called Off ${ts}`, eventType: "CONFERENCE", status: "CANCELLED", visibility: "public", startDate: new Date("2099-01-01"), endDate: new Date("2099-01-01") },
  })).id;
});

after(async () => {
  await prisma.event.deleteMany({ where: { id: eventId } });
  await cleanupOrganizers([organizerId]);
  await prisma.user.deleteMany({ where: { id: ownerId } });
  await stop();
});

test("a cancelled event's link says it was cancelled; a private one gives nothing away", async () => {
  const open = async () => {
    const response = await fetch(`${baseUrl}/api/public/events/${eventId}`);
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  };
  assert.deepEqual(await open(), { status: 404, body: { error: "This event was cancelled", code: "EVENT_CANCELLED", title: `Called Off ${ts}` } });

  await prisma.event.update({ where: { id: eventId }, data: { visibility: "private" } });
  assert.deepEqual(await open(), { status: 404, body: { error: "Event not found" } });
});
