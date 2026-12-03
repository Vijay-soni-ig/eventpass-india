import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { startTestServer } from "./helpers/testServer";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});
after(async () => {
  await stop();
});

async function organizer(label: string) {
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `vc-${label}` },
    body: JSON.stringify({ email: `vc-${label}-${ts}@example.com`, password: "TestPassword123!", fullName: `VC ${label}`, userType: "exhibitor" }),
  });
  const { token } = await signup.json();
  const boot = await fetch(`${baseUrl}/api/exhibitions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ name: `VC bootstrap ${label} ${ts}`, status: "draft", visibility: "public", ticketTypes: [], stalls: [] }),
  });
  assert.equal(boot.status, 201);
  return token as string;
}

const base = { address: "1 Convention Centre Road", city: "Ahmedabad", state: "Gujarat", country: "India" };
const json = (token: string, method: string, body: unknown) => ({
  method,
  headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
  body: JSON.stringify(body),
});

test("venue map pin: saved with both numbers, rejected when half given or out of range, clearable, and tenant-scoped", async () => {
  const a = await organizer("a");
  const b = await organizer("b");

  const half = await fetch(`${baseUrl}/api/venues`, json(a, "POST", { ...base, name: `Pin half ${ts}`, latitude: 23.02 }));
  assert.equal(half.status, 400);
  const range = await fetch(`${baseUrl}/api/venues`, json(a, "POST", { ...base, name: `Pin range ${ts}`, latitude: 91, longitude: 72 }));
  assert.equal(range.status, 400);
  const text = await fetch(`${baseUrl}/api/venues`, json(a, "POST", { ...base, name: `Pin text ${ts}`, latitude: "23.02", longitude: 72.57 }));
  assert.equal(text.status, 400);

  const created = await fetch(`${baseUrl}/api/venues`, json(a, "POST", { ...base, name: `Pin ok ${ts}`, latitude: 23.0225, longitude: 72.5714 }));
  assert.equal(created.status, 201);
  const venue = (await created.json()).venue;
  assert.equal(venue.latitude, 23.0225);
  assert.equal(venue.longitude, 72.5714);

  // Organizer B cannot move or clear organizer A's pin.
  const foreign = await fetch(`${baseUrl}/api/venues/${venue.id}`, json(b, "PATCH", { latitude: 1, longitude: 1 }));
  assert.equal(foreign.status, 404);

  const halfUpdate = await fetch(`${baseUrl}/api/venues/${venue.id}`, json(a, "PATCH", { longitude: 73 }));
  assert.equal(halfUpdate.status, 400);

  const cleared = await fetch(`${baseUrl}/api/venues/${venue.id}`, json(a, "PATCH", { latitude: null, longitude: null }));
  assert.equal(cleared.status, 200);
  const after = (await cleared.json()).venue;
  assert.equal(after.latitude, null);
  assert.equal(after.longitude, null);
});
