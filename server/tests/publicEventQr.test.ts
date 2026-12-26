import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import QRCode from "qrcode";
import { prisma } from "../src/lib/prisma";
import { publicEventUrl } from "../src/routes/sitemap";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, createStall } from "./helpers/entitlementFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const ts = Date.now();

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

test("event QR: a PNG for a published public event, nothing for drafts, private events or bad ids", async () => {
  const org = await bootstrapOrganizer(baseUrl, "qr-a", ts);
  organizerIds.push(org.organizerId);
  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { id: org.firstExhibitionId }, select: { eventId: true } });
  const id = exhibition.eventId as string;

  await prisma.event.update({ where: { id }, data: { status: "DRAFT", visibility: "public" } });
  assert.equal((await fetch(`${baseUrl}/api/public/events/${id}/qr.png`)).status, 404, "draft");

  await prisma.event.update({ where: { id }, data: { status: "PUBLISHED", visibility: "private" } });
  assert.equal((await fetch(`${baseUrl}/api/public/events/${id}/qr.png`)).status, 404, "private");

  await prisma.event.update({ where: { id }, data: { status: "PUBLISHED", visibility: "public" } });
  const res = await fetch(`${baseUrl}/api/public/events/${id}/qr.png?source=instagram`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/png");
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.equal(bytes.subarray(1, 4).toString("ascii"), "PNG");

  assert.equal((await fetch(`${baseUrl}/api/public/events/not-an-id/qr.png`)).status, 404);

  // A finished event keeps its page, so its code keeps working.
  await prisma.event.update({ where: { id }, data: { status: "COMPLETED" } });
  assert.equal((await fetch(`${baseUrl}/api/public/events/${id}/qr.png`)).status, 200, "completed");
});

test("event QR for a stall: opens the hall map on that stall, only for the event's own stalls", async () => {
  const org = await bootstrapOrganizer(baseUrl, "qr-stall", ts + 1);
  const other = await bootstrapOrganizer(baseUrl, "qr-other", ts + 2);
  organizerIds.push(org.organizerId, other.organizerId);
  const { eventId } = await prisma.exhibition.findUniqueOrThrow({ where: { id: org.firstExhibitionId }, select: { eventId: true } });
  await prisma.event.update({ where: { id: eventId as string }, data: { status: "PUBLISHED", visibility: "public" } });
  const mine = await createStall(baseUrl, org.token, org.firstExhibitionId, 5000);
  const theirs = await createStall(baseUrl, other.token, other.firstExhibitionId, 5000);
  const qr = (query: string) => fetch(`${baseUrl}/api/public/events/${eventId}/qr.png?${query}`);

  const res = await qr(`stall=${mine.body.stall.id}&source=postcard`);
  assert.equal(res.status, 200);
  const expected = await QRCode.toBuffer(`${publicEventUrl(eventId as string)}?stall=${mine.body.stall.id}&utm_source=postcard`, { errorCorrectionLevel: "M", margin: 1, width: 480 });
  assert.ok(Buffer.from(await res.arrayBuffer()).equals(expected), "the code holds the link to that stall");

  assert.equal((await qr(`stall=${theirs.body.stall.id}`)).status, 404, "another event's stall");
  assert.equal((await qr("stall=A-12")).status, 404, "not a stall id");
  assert.equal((await qr("stall=")).status, 404, "empty");
});

test("hall sign codes: open the public event page at a place on the published plan, for that organizer only", async () => {
  const org = await bootstrapOrganizer(baseUrl, "qr-signs", ts + 3);
  const other = await bootstrapOrganizer(baseUrl, "qr-signs-other", ts + 4);
  organizerIds.push(org.organizerId, other.organizerId);
  const exhibitionId = org.firstExhibitionId;
  const { eventId } = await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId }, select: { eventId: true } });
  const stall = (await createStall(baseUrl, org.token, exhibitionId, 5000)).body.stall.id as string;
  const theirs = (await createStall(baseUrl, other.token, other.firstExhibitionId, 5000)).body.stall.id as string;
  const hall = await prisma.exhibitionHall.findFirst({ where: { exhibitionId }, select: { id: true } }) ?? await prisma.exhibitionHall.create({ data: { exhibitionId, name: "Hall 1" }, select: { id: true } });
  const plan = await prisma.floorPlan.create({ data: { exhibitionId, hallId: hall.id, name: "Signs", status: "published", canvasWidth: 400, canvasHeight: 300, elements: { create: { type: "entrance", x: 10, y: 10, width: 40, height: 20 } } }, include: { elements: true } });
  const gate = plan.elements[0].id;
  const ask = (signs: unknown, token: string | null = org.token) =>
    fetch(`${baseUrl}/api/exhibitions/${exhibitionId}/hall-sign-codes`, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ signs }) });

  await prisma.event.update({ where: { id: eventId as string }, data: { status: "DRAFT", visibility: "public" } });
  assert.equal((await ask([{ here: stall }])).status, 409, "no public page to open yet");

  await prisma.event.update({ where: { id: eventId as string }, data: { status: "PUBLISHED", visibility: "public" } });
  const res = await ask([{ here: gate, near: stall }, { here: stall }]);
  assert.equal(res.status, 200);
  const { codes } = (await res.json()) as { codes: string[] };
  const code = (query: string) => QRCode.toString(`${publicEventUrl(eventId as string)}?${query}&utm_source=hall-sign`, { type: "svg", errorCorrectionLevel: "M", margin: 1 });
  assert.deepEqual(codes, [await code(`here=${gate}&near=${stall}`), await code(`here=${stall}`)]);

  assert.equal((await ask([{ here: theirs }])).status, 400, "another exhibition's stall");
  assert.equal((await ask([{ here: stall, near: gate }])).status, 400, "only a stall is a lasting neighbour");
  assert.equal((await ask([])).status, 400, "no signs");
  assert.equal((await ask([{ here: stall }], other.token)).status, 404, "another organizer");
  assert.equal((await ask([{ here: stall }], null)).status, 401, "signed out");
});
