import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, setSubscription } from "./helpers/entitlementFixtures";
import { copyEndDate, copyName } from "../src/lib/eventSeries";

let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const ts = Date.now();

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await prisma.eventSeries.deleteMany({ where: { organizerId: { in: organizerIds } } });
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

test("a copy keeps the source's length and names a different city", () => {
  const source = { startDate: new Date("2027-03-01"), endDate: new Date("2027-03-03") };
  assert.equal(copyEndDate(source, new Date("2027-04-10"))?.toISOString().slice(0, 10), "2027-04-12");
  assert.equal(copyEndDate({ startDate: null, endDate: null }, new Date("2027-04-10")), null);
  assert.equal(copyName("Expo", "Pune", "Mumbai"), "Expo – Mumbai");
  assert.equal(copyName("Expo", "Pune", " pune "), "Expo");
  assert.equal(copyName("Expo", null, null), "Expo");
});

test("repeat: draft copies on new dates in one series; the public page lists the other dates", async () => {
  const org = await bootstrapOrganizer(baseUrl, "series-a", ts);
  organizerIds.push(org.organizerId);
  await setSubscription(org.organizerId, "growth-annual", "active");
  const auth = { "Content-Type": "application/json", Authorization: `Bearer ${org.token}` };
  const source = await prisma.exhibition.findUniqueOrThrow({ where: { id: org.firstExhibitionId }, select: { eventId: true, name: true } });
  const sourceEventId = source.eventId as string;
  await prisma.exhibition.update({ where: { id: org.firstExhibitionId }, data: { city: "Pune", startDate: new Date("2027-03-01"), endDate: new Date("2027-03-02") } });
  await prisma.event.update({ where: { id: sourceEventId }, data: { status: "PUBLISHED", visibility: "public", city: "Pune", startDate: new Date("2027-03-01"), endDate: new Date("2027-03-02") } });

  const res = await fetch(`${baseUrl}/api/organizer/event-series/repeat`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ exhibitionId: org.firstExhibitionId, name: "Spring tour", occurrences: [{ startDate: "2027-04-05" }, { startDate: "2027-05-10", city: "Mumbai" }] }),
  });
  const body = (await res.json()) as { series: { id: string; name: string }; exhibitions: Array<{ id: string; eventId: string; name: string; city: string | null }> };
  assert.equal(res.status, 201, JSON.stringify(body));
  assert.equal(body.series.name, "Spring tour");
  assert.equal(body.exhibitions.length, 2);
  assert.equal(body.exhibitions[1].name, `${source.name} – Mumbai`);
  assert.equal(body.exhibitions[1].city, "Mumbai");
  const copy = await prisma.exhibition.findUniqueOrThrow({ where: { id: body.exhibitions[0].id } });
  assert.equal(copy.status, "draft");
  assert.equal(copy.startDate?.toISOString().slice(0, 10), "2027-04-05");
  assert.equal(copy.endDate?.toISOString().slice(0, 10), "2027-04-06", "same one-day-after length as the source");
  assert.equal(await prisma.eventSeriesEvent.count({ where: { seriesId: body.series.id } }), 3, "the source plus two copies");

  // Repeating a member again joins the same series.
  const again = await fetch(`${baseUrl}/api/organizer/event-series/repeat`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ exhibitionId: body.exhibitions[0].id, occurrences: [{ startDate: "2027-06-01" }] }),
  });
  assert.equal(again.status, 201, await again.clone().text());
  assert.equal(((await again.json()) as { series: { id: string } }).series.id, body.series.id);

  // Public: drafts are not listed, so nothing to show until a sibling is published.
  const publicSeries = async (id: string) => ((await (await fetch(`${baseUrl}/api/public/events/${id}/series`)).json()) as { series: null | { name: string; events: Array<{ id: string }> } }).series;
  assert.equal(await publicSeries(sourceEventId), null);
  await prisma.event.update({ where: { id: body.exhibitions[1].eventId }, data: { status: "PUBLISHED", visibility: "public", startDate: new Date("2027-05-10"), endDate: new Date("2027-05-11") } });
  const shown = await publicSeries(sourceEventId);
  assert.equal(shown?.name, "Spring tour");
  assert.deepEqual(shown?.events.map((e) => e.id).sort(), [sourceEventId, body.exhibitions[1].eventId].sort());
  assert.equal(await publicSeries("00000000-0000-4000-8000-000000000000"), null);
});

test("repeat needs a real list of dates and the organizer's own exhibition", async () => {
  const a = await bootstrapOrganizer(baseUrl, "series-b", ts + 1);
  const b = await bootstrapOrganizer(baseUrl, "series-c", ts + 2);
  organizerIds.push(a.organizerId, b.organizerId);
  const post = (token: string, body: unknown) =>
    fetch(`${baseUrl}/api/organizer/event-series/repeat`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });

  assert.equal((await post(a.token, { exhibitionId: a.firstExhibitionId, occurrences: [] })).status, 400);
  assert.equal((await post(a.token, { exhibitionId: a.firstExhibitionId, occurrences: [{ startDate: "soon" }] })).status, 400);
  const tooMany = Array.from({ length: 13 }, (_, i) => ({ startDate: `2027-0${(i % 9) + 1}-01` }));
  assert.equal((await post(a.token, { exhibitionId: a.firstExhibitionId, occurrences: tooMany })).status, 400);
  assert.equal((await post(b.token, { exhibitionId: a.firstExhibitionId, occurrences: [{ startDate: "2027-04-05" }] })).status, 404, "another organizer's exhibition");
  assert.equal((await fetch(`${baseUrl}/api/organizer/event-series/repeat`, { method: "POST" })).status, 401);
});

test("manage: list the dates, rename, remove a date, dissolve at one; another organizer sees nothing", async () => {
  const org = await bootstrapOrganizer(baseUrl, "series-m", ts + 10);
  const other = await bootstrapOrganizer(baseUrl, "series-n", ts + 11);
  organizerIds.push(org.organizerId, other.organizerId);
  await setSubscription(org.organizerId, "growth-annual", "active");
  const auth = { "Content-Type": "application/json", Authorization: `Bearer ${org.token}` };
  const otherAuth = { "Content-Type": "application/json", Authorization: `Bearer ${other.token}` };
  const source = await prisma.exhibition.findUniqueOrThrow({ where: { id: org.firstExhibitionId }, select: { eventId: true } });
  const sourceEventId = source.eventId as string;
  const made = await fetch(`${baseUrl}/api/organizer/event-series/repeat`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ exhibitionId: org.firstExhibitionId, name: "Tour", occurrences: [{ startDate: "2027-08-01" }, { startDate: "2027-09-01" }] }),
  });
  assert.equal(made.status, 201, await made.clone().text());
  const { series, exhibitions } = (await made.json()) as { series: { id: string }; exhibitions: Array<{ eventId: string }> };

  const listed = (await (await fetch(`${baseUrl}/api/organizer/event-series/for-event/${exhibitions[0].eventId}`, { headers: auth })).json()) as { series: { id: string; name: string; events: Array<{ id: string }> } | null };
  assert.equal(listed.series?.id, series.id);
  assert.equal(listed.series?.events.length, 3);
  const hidden = (await (await fetch(`${baseUrl}/api/organizer/event-series/for-event/${exhibitions[0].eventId}`, { headers: otherAuth })).json()) as { series: unknown };
  assert.equal(hidden.series, null, "another organizer cannot see it");

  assert.equal((await fetch(`${baseUrl}/api/organizer/event-series/${series.id}`, { method: "PATCH", headers: otherAuth, body: JSON.stringify({ name: "Hijack" }) })).status, 404);
  assert.equal((await fetch(`${baseUrl}/api/organizer/event-series/${series.id}`, { method: "PATCH", headers: auth, body: JSON.stringify({ name: "x" }) })).status, 400);
  const renamed = await fetch(`${baseUrl}/api/organizer/event-series/${series.id}`, { method: "PATCH", headers: auth, body: JSON.stringify({ name: "Autumn tour" }) });
  assert.equal(renamed.status, 200);
  assert.equal((await prisma.eventSeries.findUniqueOrThrow({ where: { id: series.id } })).name, "Autumn tour");

  assert.equal((await fetch(`${baseUrl}/api/organizer/event-series/${series.id}/events/${exhibitions[0].eventId}`, { method: "DELETE", headers: otherAuth })).status, 404);
  const first = await fetch(`${baseUrl}/api/organizer/event-series/${series.id}/events/${exhibitions[0].eventId}`, { method: "DELETE", headers: auth });
  assert.deepEqual(await first.json(), { ok: true, dissolved: false });
  assert.ok(await prisma.event.findUnique({ where: { id: exhibitions[0].eventId } }), "the event itself is kept");
  const second = await fetch(`${baseUrl}/api/organizer/event-series/${series.id}/events/${exhibitions[1].eventId}`, { method: "DELETE", headers: auth });
  assert.deepEqual(await second.json(), { ok: true, dissolved: true });
  assert.equal(await prisma.eventSeries.count({ where: { id: series.id } }), 0, "a series of one is dissolved");
  assert.equal(await prisma.eventSeriesEvent.count({ where: { eventId: sourceEventId } }), 0);
});

test("repeat a standalone event: draft copies with their own tickets, sale windows moved with the date", async () => {
  const org = await bootstrapOrganizer(baseUrl, "series-ev", ts + 20);
  const other = await bootstrapOrganizer(baseUrl, "series-ev-other", ts + 21);
  organizerIds.push(org.organizerId, other.organizerId);
  await setSubscription(org.organizerId, "growth-annual", "active");
  const auth = { "Content-Type": "application/json", Authorization: `Bearer ${org.token}` };
  const made = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ eventType: "WORKSHOP", title: "Pottery class", description: "Hands on", startDate: "2027-03-06", endDate: "2027-03-06", venue: "Studio 4", city: "Pune" }),
  });
  assert.equal(made.status, 201, await made.clone().text());
  const sourceId = ((await made.json()) as { event: { id: string } }).event.id;
  await prisma.event.update({ where: { id: sourceId }, data: { status: "PUBLISHED" } });
  await prisma.eventTicketType.create({
    data: { eventId: sourceId, name: "Seat", price: 900, capacity: 12, saleStartsAt: new Date("2027-02-01T04:30:00Z"), saleEndsAt: new Date("2027-03-05T18:30:00Z"), accessZones: ["Studio"] },
  });
  await prisma.eventTicketType.create({ data: { eventId: sourceId, name: "Retired", price: 1, capacity: 1, status: "ARCHIVED" } });

  const post = (headers: Record<string, string>, body: unknown) =>
    fetch(`${baseUrl}/api/organizer/event-series/repeat`, { method: "POST", headers, body: JSON.stringify(body) });

  const res = await post(auth, { eventId: sourceId, occurrences: [{ startDate: "2027-03-13" }, { startDate: "2027-04-03", city: "Mumbai" }] });
  const body = (await res.json()) as { series: { id: string; name: string }; events: Array<{ id: string; title: string; city: string | null }> };
  assert.equal(res.status, 201, JSON.stringify(body));
  assert.equal(body.series.name, "Pottery class", "the series is named after the event");
  assert.deepEqual(body.events.map((e) => e.title), ["Pottery class", "Pottery class – Mumbai"]);

  const first = await prisma.event.findUniqueOrThrow({ where: { id: body.events[0].id }, include: { ticketTypes: true } });
  assert.equal(first.status, "DRAFT");
  assert.equal(first.startDate?.toISOString().slice(0, 10), "2027-03-13");
  assert.equal(first.endDate?.toISOString().slice(0, 10), "2027-03-13");
  assert.equal(first.city, "Pune");
  assert.equal(first.ticketTypes.length, 1, "archived ticket types stay behind");
  const seat = first.ticketTypes[0];
  assert.equal(seat.name, "Seat");
  assert.equal(seat.saleStartsAt?.toISOString(), "2027-02-08T04:30:00.000Z", "sales open a week later, like the date");
  assert.equal(seat.saleEndsAt?.toISOString(), "2027-03-12T18:30:00.000Z");
  assert.deepEqual(seat.accessZones, ["Studio"]);
  assert.equal(await prisma.eventTicket.count({ where: { eventId: first.id } }), 0);
  const second = await prisma.event.findUniqueOrThrow({ where: { id: body.events[1].id }, include: { ticketTypes: true } });
  assert.equal(second.city, "Mumbai");
  assert.equal(second.ticketTypes[0].saleStartsAt?.toISOString(), "2027-03-01T04:30:00.000Z", "four weeks later");
  assert.equal(await prisma.eventSeriesEvent.count({ where: { seriesId: body.series.id } }), 3);
  assert.equal((await prisma.event.findUniqueOrThrow({ where: { id: sourceId } })).status, "PUBLISHED", "the original is untouched");

  // Another organizer can't repeat it; an exhibition's event goes through the exhibition; an undated event can't.
  assert.equal((await post({ "Content-Type": "application/json", Authorization: `Bearer ${other.token}` }, { eventId: sourceId, occurrences: [{ startDate: "2027-05-01" }] })).status, 404);
  const exhibitionEventId = (await prisma.exhibition.findUniqueOrThrow({ where: { id: org.firstExhibitionId }, select: { eventId: true } })).eventId as string;
  assert.equal((await post(auth, { eventId: exhibitionEventId, occurrences: [{ startDate: "2027-05-01" }] })).status, 400);
  assert.equal((await post(auth, { eventId: sourceId, exhibitionId: org.firstExhibitionId, occurrences: [{ startDate: "2027-05-01" }] })).status, 400, "one source only");
  await prisma.event.update({ where: { id: body.events[0].id }, data: { startDate: null, endDate: null } });
  assert.equal((await post(auth, { eventId: body.events[0].id, occurrences: [{ startDate: "2027-05-01" }] })).status, 409);
});
