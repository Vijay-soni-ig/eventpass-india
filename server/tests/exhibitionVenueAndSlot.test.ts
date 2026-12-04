import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer } from "./helpers/entitlementFixtures";
import { prisma } from "../src/lib/prisma";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();

before(async () => { ({ baseUrl, stop } = await startTestServer()); });
after(async () => { await stop(); });

const json = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}` });
const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const body = (name: string, extra: object = {}) => JSON.stringify({ name, status: "draft", venue: "Hall", city: "Pune", startDate: day(5), endDate: day(6), ticketTypes: [], stalls: [], ...extra });

// Regression: a cancelled exhibition kept using the organizer's plan slot, so after
// cancelling their only event a Free-plan organizer could not create another.
test("a cancelled exhibition frees the plan's exhibition slot", async () => {
  const org = await bootstrapOrganizer(baseUrl, "slot", ts);
  const blocked = await fetch(`${baseUrl}/api/exhibitions`, { method: "POST", headers: json(org.token), body: body("Second") });
  assert.equal(blocked.status, 409, "Free plan allows one active exhibition");

  await prisma.exhibition.update({ where: { id: org.firstExhibitionId }, data: { status: "cancelled" } });
  const allowed = await fetch(`${baseUrl}/api/exhibitions`, { method: "POST", headers: json(org.token), body: body("Second") });
  assert.equal(allowed.status, 201, await allowed.text());
});

// The create wizard now lets an organizer pick a saved venue.
test("creating an exhibition with a saved venue links the Event to it, and rejects another organizer's venue", async () => {
  const mine = await bootstrapOrganizer(baseUrl, "venue-a", ts);
  const other = await bootstrapOrganizer(baseUrl, "venue-b", ts);
  const venueRes = await fetch(`${baseUrl}/api/venues`, { method: "POST", headers: json(mine.token), body: JSON.stringify({ name: `Mine ${ts}`, address: "MG Road", city: "Pune", state: "Maharashtra", country: "India" }) });
  assert.equal(venueRes.status, 201, await venueRes.clone().text());
  const venueId = ((await venueRes.json()) as { venue: { id: string } }).venue.id;
  await prisma.exhibition.update({ where: { id: mine.firstExhibitionId }, data: { status: "cancelled" } });
  await prisma.exhibition.update({ where: { id: other.firstExhibitionId }, data: { status: "cancelled" } });

  const ok = await fetch(`${baseUrl}/api/exhibitions`, { method: "POST", headers: json(mine.token), body: body("With venue", { venueId }) });
  assert.equal(ok.status, 201, await ok.clone().text());
  const created = (await ok.json()) as { exhibition: { eventId: string | null; id: string } };
  const event = await prisma.event.findFirstOrThrow({ where: { exhibition: { is: { id: created.exhibition.id } } }, select: { venueId: true } });
  assert.equal(event.venueId, venueId);

  const stolen = await fetch(`${baseUrl}/api/exhibitions`, { method: "POST", headers: json(other.token), body: body("Stolen venue", { venueId }) });
  assert.ok(stolen.status >= 400 && stolen.status < 500, `another organizer's venue must be refused, got ${stolen.status}`);
});
