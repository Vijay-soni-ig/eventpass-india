import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

/**
 * "Getting there": the organizer writes how to reach the event by public transport and where to park, and the
 * public event page receives that with the linked venue's public entrances and its parking areas.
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
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await cleanupOrganizers(organizerIds);
  } catch (error) {
    console.error("eventGettingThere cleanup failed", error);
  } finally {
    await stop();
  }
});

const auth = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}` });

interface PublicGettingThere {
  transitInfo: string | null;
  parkingInfo: string | null;
  physicalVenue: {
    entrances: Array<{ name: string; type: string; isAccessible: boolean }>;
    parkingAreas: Array<{ name: string; totalSpaces: number; accessibleSpaces: number; evChargingSpaces: number }>;
  } | null;
}

test("an organizer adds transport and parking notes, and the public page shows them with the venue's ways in and parking", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "getting-there", ts);
  organizerIds.push(organizer.organizerId);
  const venue = await prisma.venue.create({
    data: {
      organizerId: organizer.organizerId,
      name: `Expo Centre ${ts}`,
      city: "Pune",
      entrances: {
        create: [
          { name: "Gate 1", type: "main", isAccessible: true, sortOrder: 1 },
          { name: "Gate 4", type: "secondary", isAccessible: false, sortOrder: 2 },
          { name: "Fire exit", type: "emergency", isEmergencyExit: true },
          { name: "Loading bay", type: "service" },
          { name: "Back door", type: "other", isPublic: false },
          { name: "Old gate", type: "main", status: "inactive" },
        ],
      },
      parkingAreas: {
        create: [
          { name: "P1", type: "multilevel", totalSpaces: 400, accessibleSpaces: 12, evChargingSpaces: 8, sortOrder: 1 },
          { name: "Closed lot", type: "surface", totalSpaces: 50, status: "archived" },
        ],
      },
    },
  });

  const created = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: auth(organizer.token),
    body: JSON.stringify({ eventType: "CONFERENCE", title: `Getting there ${ts}`, status: "DRAFT", visibility: "public", venue: venue.name, city: "Pune", startDate: "2027-03-01", endDate: "2027-03-02" }),
  });
  const createdBody = await created.json() as { event: { id: string } };
  assert.equal(created.status, 201, JSON.stringify(createdBody));
  const eventId = createdBody.event.id;
  eventIds.push(eventId);
  const patch = (body: unknown, token = organizer.token) => fetch(`${baseUrl}/api/events/${eventId}`, { method: "PATCH", headers: auth(token), body: JSON.stringify(body) });

  // At most 300 characters each.
  const tooLong = await patch({ transitInfo: "x".repeat(301) });
  assert.equal(tooLong.status, 400);
  assert.match((await tooLong.json() as { error: string }).error, /Public transport can be at most 300 characters/);

  // Another organizer cannot change it.
  const stranger = await bootstrapOrganizer(baseUrl, "getting-there-other", ts);
  organizerIds.push(stranger.organizerId);
  assert.equal((await patch({ transitInfo: "Metro" }, stranger.token)).status, 404);

  const saved = await patch({ venueId: venue.id, transitInfo: "  Metro: Civil Court (Purple line), exit 2, 5 min walk  ", parkingInfo: "Free parking at P1 on Gate 1 road" });
  assert.equal(saved.status, 200, await saved.text());
  const stored = await prisma.event.findUniqueOrThrow({ where: { id: eventId } });
  assert.equal(stored.transitInfo, "Metro: Civil Court (Purple line), exit 2, 5 min walk");
  assert.equal(stored.parkingInfo, "Free parking at P1 on Gate 1 road");

  await prisma.event.update({ where: { id: eventId }, data: { status: "PUBLISHED" } });
  const publicEvent = (await (await fetch(`${baseUrl}/api/public/events/${eventId}`)).json() as { event: PublicGettingThere }).event;
  assert.equal(publicEvent.transitInfo, "Metro: Civil Court (Purple line), exit 2, 5 min walk");
  assert.equal(publicEvent.parkingInfo, "Free parking at P1 on Gate 1 road");
  // Only the ways in a visitor can use: no emergency, service, private or inactive entrances.
  assert.deepEqual(publicEvent.physicalVenue?.entrances.map((e) => [e.name, e.type, e.isAccessible]), [["Gate 1", "main", true], ["Gate 4", "secondary", false]]);
  // Only parking that is open.
  assert.deepEqual(publicEvent.physicalVenue?.parkingAreas.map((p) => [p.name, p.totalSpaces, p.accessibleSpaces, p.evChargingSpaces]), [["P1", 400, 12, 8]]);

  // Blank text clears a line.
  assert.equal((await patch({ transitInfo: "   ", parkingInfo: null })).status, 200);
  const cleared = (await (await fetch(`${baseUrl}/api/public/events/${eventId}`)).json() as { event: PublicGettingThere }).event;
  assert.equal(cleared.transitInfo, null);
  assert.equal(cleared.parkingInfo, null);
});
