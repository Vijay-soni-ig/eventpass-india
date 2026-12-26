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
