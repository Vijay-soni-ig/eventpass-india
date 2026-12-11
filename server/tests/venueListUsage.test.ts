import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();

before(async () => { ({ baseUrl, stop } = await startTestServer()); });
after(async () => { await stop(); await prisma.$disconnect(); });

async function organizer(label: string) {
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `vlu-${label}-${ts}` },
    body: JSON.stringify({ email: `vlu-${label}-${ts}@example.com`, password: "TestPassword123!", fullName: `VLU ${label}`, userType: "exhibitor" }),
  });
  const { token } = await signup.json();
  const boot = await fetch(`${baseUrl}/api/exhibitions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ name: `VLU bootstrap ${label} ${ts}`, status: "draft", visibility: "public", ticketTypes: [], stalls: [] }),
  });
  assert.equal(boot.status, 201);
  return token as string;
}

const auth = (token: string, method = "GET", body?: unknown) => ({
  method,
  headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const isoDay = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

type Usage = { events: number; upcoming: number; next: { id: string; title: string } | null };
type Listed = { id: string; status: string; usage: Usage };
const list = async (token: string, query: string) => {
  const res = await fetch(`${baseUrl}/api/venues?${query}`, auth(token));
  assert.equal(res.status, 200);
  return (await res.json()) as { venues: Listed[]; total: number; counts: { active: number; archived: number } };
};

test("the venue list says which events use each venue, and counts both tabs", async () => {
  const token = await organizer("usage");
  const make = async (name: string, extra: Record<string, unknown> = {}) => {
    const res = await fetch(`${baseUrl}/api/venues`, auth(token, "POST", { name, address: `12 ${name} Marg`, city: "Ahmedabad", state: "Gujarat", country: "India", ...extra }));
    assert.equal(res.status, 201);
    return (await res.json()).venue.id as string;
  };
  const busy = await make(`Busy hall ${ts}`);
  const quiet = await make(`Quiet hall ${ts}`, { state: "Rajasthan", address: `9 Lakeside ${ts} Road` });
  const old = await make(`Old hall ${ts}`);

  const event = async (title: string, start: number, end: number) => {
    const res = await fetch(`${baseUrl}/api/events`, auth(token, "POST", { eventType: "CONFERENCE", title, startDate: isoDay(start), endDate: isoDay(end), venue: "Hall", city: "Ahmedabad", venueId: busy }));
    assert.equal(res.status, 201, await res.clone().text());
    return (await res.json()).event.id as string;
  };
  const soon = await event(`Soon ${ts}`, 10, 11);
  await event(`Later ${ts}`, 40, 41);
  const past = await event(`Past ${ts}`, 70, 71);
  await prisma.event.update({ where: { id: past }, data: { startDate: new Date(isoDay(-20)), endDate: new Date(isoDay(-19)) } });
  const cancelled = await event(`Cancelled ${ts}`, 100, 101);
  await prisma.event.update({ where: { id: cancelled }, data: { status: "CANCELLED" } });

  // Inactive venues are not archived: they belong on the Active tab.
  await prisma.venue.update({ where: { id: quiet }, data: { status: "inactive" } });
  const archive = await fetch(`${baseUrl}/api/venues/${old}`, auth(token, "DELETE"));
  assert.equal(archive.status, 204);

  const active = await list(token, "pageSize=25");
  assert.deepEqual(active.counts, { active: 2, archived: 1 });
  const busyRow = active.venues.find((venue) => venue.id === busy)!;
  assert.deepEqual({ events: busyRow.usage.events, upcoming: busyRow.usage.upcoming }, { events: 3, upcoming: 2 }, "the cancelled event does not count");
  assert.equal(busyRow.usage.next?.id, soon);
  const quietRow = active.venues.find((venue) => venue.id === quiet)!;
  assert.equal(quietRow.status, "inactive");
  assert.deepEqual(quietRow.usage, { events: 0, upcoming: 0, next: null });

  const archived = await list(token, "status=archived");
  assert.deepEqual(archived.venues.map((venue) => venue.id), [old]);

  // Search reaches the state and the address too.
  assert.deepEqual((await list(token, "q=rajasthan")).venues.map((venue) => venue.id), [quiet]);
  assert.deepEqual((await list(token, `q=${encodeURIComponent(`lakeside ${ts}`)}`)).venues.map((venue) => venue.id), [quiet]);

  // Paging keeps the total.
  const paged = await list(token, "pageSize=1&page=2");
  assert.equal(paged.total, 2);
  assert.equal(paged.venues.length, 1);

  // Another organizer sees none of these venues or their events.
  const stranger = await organizer("stranger");
  const theirs = await list(stranger, "pageSize=25");
  assert.ok(!theirs.venues.some((venue) => [busy, quiet, old].includes(venue.id)));
  assert.deepEqual(theirs.counts, { active: 0, archived: 0 });
});
