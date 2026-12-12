import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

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
});
