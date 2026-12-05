// Event start/end times: optional "HH:mm" in the event's timezone.
import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { startTestServer } from "./helpers/testServer";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();

before(async () => { ({ baseUrl, stop } = await startTestServer()); });
after(async () => { await stop(); });

let cachedToken: Promise<string> | undefined;
const organizerToken = () => (cachedToken ??= createOrganizerToken());

async function createOrganizerToken() {
  const r = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `evtimes-${ts}` },
    body: JSON.stringify({ email: `evtimes-${ts}@example.com`, password: "TestPassword123!", fullName: "Event Times", userType: "exhibitor" }),
  });
  assert.equal(r.status, 201);
  const token = (await r.json()).token as string;
  // Creating an Exhibition provisions the organizer profile, as in the other Event tests.
  const ex = await fetch(`${baseUrl}/api/exhibitions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ name: `Times bootstrap ${ts}`, status: "draft", visibility: "public", ticketTypes: [], stalls: [] }),
  });
  assert.equal(ex.status, 201);
  return token;
}

const post = (token: string, body: Record<string, unknown>) =>
  fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ eventType: "CONFERENCE", title: "Times Conference", startDate: "2026-12-20", endDate: "2026-12-20", city: "Pune", ...body }),
  });

test("an Event stores start and end times and returns them", async () => {
  const token = await organizerToken();
  const r = await post(token, { startTime: "09:30", endTime: "17:00" });
  assert.equal(r.status, 201);
  const { event } = await r.json();
  assert.equal(event.startTime, "09:30");
  assert.equal(event.endTime, "17:00");

  const patch = await fetch(`${baseUrl}/api/events/${event.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ endTime: null }),
  });
  assert.equal(patch.status, 200);
  assert.equal((await patch.json()).event.endTime, null);
});

test("rejects malformed times and a same-day end time at or before the start time", async () => {
  const token = await organizerToken();
  assert.equal((await post(token, { startTime: "9am" })).status, 400);
  assert.equal((await post(token, { startTime: "25:00" })).status, 400);
  const order = await post(token, { startTime: "17:00", endTime: "09:00" });
  assert.equal(order.status, 400);
  assert.match((await order.json()).error, /End time must be after/);
  // A multi-day event may end earlier in the day than it started.
  assert.equal((await post(token, { endDate: "2026-12-21", startTime: "17:00", endTime: "09:00" })).status, 201);
});
