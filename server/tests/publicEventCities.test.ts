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

async function eventOf(exhibitionId: string) {
  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId }, select: { eventId: true } });
  return exhibition.eventId as string;
}

const cities = async () => ((await (await fetch(`${baseUrl}/api/public/event-cities`)).json()) as { cities: Array<{ city: string; count: number }> }).cities;

test("event cities: only cities with upcoming public events, one entry per city, with counts", async () => {
  const a = await bootstrapOrganizer(baseUrl, "cities-a", ts);
  const b = await bootstrapOrganizer(baseUrl, "cities-b", ts + 1);
  const c = await bootstrapOrganizer(baseUrl, "cities-c", ts + 2);
  const d = await bootstrapOrganizer(baseUrl, "cities-d", ts + 3);
  organizerIds.push(a.organizerId, b.organizerId, c.organizerId, d.organizerId);
  const future = new Date(Date.now() + 10 * 86_400_000);
  const past = new Date(Date.now() - 10 * 86_400_000);

  const [ea, eb, ec, ed] = await Promise.all([a, b, c, d].map((x) => eventOf(x.firstExhibitionId)));
  const city = `Testville${ts}`;
  await prisma.event.update({ where: { id: ea }, data: { city, status: "PUBLISHED", visibility: "public", endDate: future } });
  await prisma.event.update({ where: { id: eb }, data: { city: ` ${city.toUpperCase()} `, status: "PUBLISHED", visibility: "public", endDate: future } });
  // A private event, and one that is over, do not count.
  await prisma.event.update({ where: { id: ec }, data: { city: `Hiddenville${ts}`, status: "PUBLISHED", visibility: "private", endDate: future } });
  await prisma.event.update({ where: { id: ed }, data: { city: `Oldville${ts}`, status: "PUBLISHED", visibility: "public", startDate: past, endDate: past } });

  const list = await cities();
  const mine = list.filter((x) => x.city.toLowerCase().trim() === city.toLowerCase());
  assert.equal(mine.length, 1, "differently written spellings are one city");
  assert.equal(mine[0].count, 2);
  assert.ok(!list.some((x) => x.city === `Hiddenville${ts}`), "private events are not listed");
  assert.ok(!list.some((x) => x.city === `Oldville${ts}`), "finished events are not listed");
  assert.ok(list.every((x) => x.city === x.city.trim() && x.city.length > 0));
});
