import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const userIds: string[] = [];
const eventIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await prisma.eventExhibitorParticipation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.organizerMembership.deleteMany({ where: { userId: { in: userIds } } });
    await cleanupOrganizers(organizerIds);
    const businesses = await prisma.exhibitorBusiness.findMany({ where: { ownerId: { in: userIds } }, select: { id: true } });
    await prisma.exhibitorMembership.deleteMany({ where: { exhibitorBusinessId: { in: businesses.map((b) => b.id) } } });
    await prisma.exhibitorBusiness.deleteMany({ where: { id: { in: businesses.map((b) => b.id) } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("exhibitors overview cleanup failed", error);
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

const auth = (token: string, method = "GET", body?: unknown) => ({
  method,
  headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

async function exhibitorAccount(label: string) {
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `eov-${label}-${ts}` },
    body: JSON.stringify({ email: `eov-${label}-${ts}@example.com`, password: "TestPassword123!", fullName: `EOV ${label}`, userType: "exhibitor", companyName: `EOV ${label} Exhibits` }),
  });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  userIds.push(body.user.id);
  return body.token as string;
}

type Overview = {
  exhibitions: { id: string }[];
  participants: { id: string }[];
  events: { id: string; title: string }[];
  eventParticipants: { id: string; eventId: string; eventName: string; status: string; applicationNote: string | null; business: { companyName: string | null } | null }[];
};
const overview = async (token: string) => {
  const res = await fetch(`${baseUrl}/api/exhibitions/exhibitors`, auth(token));
  assert.equal(res.status, 200);
  return (await res.json()) as Overview;
};

test("the Exhibitors overview also lists applications to the organizer's other events", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "eov-owner", ts);
  organizerIds.push(organizer.organizerId);
  const makeEvent = async (title: string) => {
    const event = await prisma.event.create({
      data: {
        organizerId: organizer.organizerId, ownerId: organizer.userId, title, eventType: "CONFERENCE", status: "PUBLISHED", visibility: "public",
        startDate: new Date("2027-06-01T00:00:00.000Z"), endDate: new Date("2027-06-02T00:00:00.000Z"), venue: "Hall", city: "Pune",
      },
      select: { id: true },
    });
    eventIds.push(event.id);
    return event.id;
  };
  const withExhibitors = await makeEvent(`EOV conf ${ts}`);
  const withoutExhibitors = await makeEvent(`EOV no-expo ${ts}`);
  const enable = await fetch(`${baseUrl}/api/events/${withExhibitors}/modules/EXHIBITORS`, auth(organizer.token, "PUT", { enabled: true }));
  assert.equal(enable.status, 200, await enable.text());

  const applicant = await exhibitorAccount("applicant");
  const apply = await fetch(`${baseUrl}/api/event-exhibitor-participations`, auth(applicant, "POST", { eventId: withExhibitors, applicationNote: "Event gadgets" }));
  assert.equal(apply.status, 201, await apply.clone().text());
  const participationId = (await apply.json()).participation.id as string;

  const body = await overview(organizer.token);
  assert.ok(body.exhibitions.some((ex) => ex.id === organizer.firstExhibitionId), "exhibitions are still listed");
  assert.ok(body.events.some((ev) => ev.id === withExhibitors));
  assert.ok(!body.events.some((ev) => ev.id === withoutExhibitors), "an event without the Exhibitors module is not offered");
  const row = body.eventParticipants.find((p) => p.id === participationId);
  assert.equal(row?.status, "APPLIED");
  assert.equal(row?.eventName, `EOV conf ${ts}`);
  assert.equal(row?.applicationNote, "Event gadgets");
  assert.ok(row?.business?.companyName !== undefined);

  // Reviewing through the event's own route is reflected here.
  const review = await fetch(`${baseUrl}/api/event-exhibitor-participations/events/${withExhibitors}/${participationId}/review`, auth(organizer.token, "PATCH", { status: "CONFIRMED" }));
  assert.equal(review.status, 200, await review.clone().text());
  assert.equal((await overview(organizer.token)).eventParticipants.find((p) => p.id === participationId)?.status, "CONFIRMED");

  // An archived event drops out.
  await prisma.event.update({ where: { id: withExhibitors }, data: { archivedAt: new Date() } });
  assert.ok(!(await overview(organizer.token)).eventParticipants.some((p) => p.id === participationId));
  await prisma.event.update({ where: { id: withExhibitors }, data: { archivedAt: null } });

  // Another organizer sees none of it.
  const stranger = await bootstrapOrganizer(baseUrl, "eov-stranger", ts);
  organizerIds.push(stranger.organizerId);
  const theirs = await overview(stranger.token);
  assert.ok(!theirs.eventParticipants.some((p) => p.id === participationId));
  assert.ok(!theirs.events.some((ev) => ev.id === withExhibitors));
});
