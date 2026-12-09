import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { startTestServer } from "./helpers/testServer";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();

before(async () => { ({ baseUrl, stop } = await startTestServer()); });
after(async () => { await stop(); });

async function organizer(label: string) {
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `vec-${label}` },
    body: JSON.stringify({ email: `vec-${label}-${ts}@example.com`, password: "TestPassword123!", fullName: `VEC ${label}`, userType: "exhibitor" }),
  });
  const { token } = await signup.json();
  const boot = await fetch(`${baseUrl}/api/exhibitions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ name: `VEC bootstrap ${label} ${ts}`, status: "draft", visibility: "public", ticketTypes: [], stalls: [] }),
  });
  assert.equal(boot.status, 201);
  return token as string;
}

const base = { address: "1 Convention Centre Road", city: "Ahmedabad", state: "Gujarat", country: "India" };
const json = (token: string, method: string, body?: unknown) => ({
  method,
  headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

test("editing a venue can clear the postal code, code and description (empty string or null)", async () => {
  const token = await organizer("clear");
  const created = await fetch(`${baseUrl}/api/venues`, json(token, "POST", { ...base, name: `Clear ${ts}`, code: "CLR", description: "Main hall", postalCode: "380001" }));
  assert.equal(created.status, 201);
  const venue = (await created.json()).venue;
  assert.equal(venue.postalCode, "380001");

  const cleared = await fetch(`${baseUrl}/api/venues/${venue.id}`, json(token, "PATCH", { postalCode: "", code: null, description: "" }));
  assert.equal(cleared.status, 200);
  const after = (await cleared.json()).venue;
  assert.equal(after.postalCode, null);
  assert.equal(after.code, null);
  assert.equal(after.description, null);

  const bad = await fetch(`${baseUrl}/api/venues/${venue.id}`, json(token, "PATCH", { postalCode: "!!" }));
  assert.equal(bad.status, 400);
});

test("an organizerId the user does not manage is refused when creating a venue", async () => {
  const a = await organizer("own-a");
  const b = await organizer("own-b");
  const mine = await fetch(`${baseUrl}/api/venues?pageSize=1`, json(b, "GET"));
  assert.equal(mine.status, 200);
  const foreignOrganizerId = "11111111-1111-4111-8111-111111111111";
  const refused = await fetch(`${baseUrl}/api/venues`, json(a, "POST", { ...base, name: `Foreign ${ts}`, organizerId: foreignOrganizerId }));
  assert.equal(refused.status, 403);
  // organizerId is not an editable field.
  const created = await fetch(`${baseUrl}/api/venues`, json(a, "POST", { ...base, name: `Own ${ts}` }));
  const venue = (await created.json()).venue;
  const moved = await fetch(`${baseUrl}/api/venues/${venue.id}`, json(a, "PATCH", { organizerId: foreignOrganizerId }));
  assert.equal(moved.status, 400);
});

test("archived venues are listed with status=archived, and the detail can include archived zones and spaces", async () => {
  const token = await organizer("arch");
  const created = await fetch(`${baseUrl}/api/venues`, json(token, "POST", { ...base, name: `Arch ${ts}` }));
  const venue = (await created.json()).venue;
  const building = (await (await fetch(`${baseUrl}/api/venues/${venue.id}/buildings`, json(token, "POST", { name: "Main" }))).json()).building;
  const floor = (await (await fetch(`${baseUrl}/api/venues/buildings/${building.id}/floors`, json(token, "POST", { name: "Ground", level: 0 }))).json()).floor;
  const zone = (await (await fetch(`${baseUrl}/api/venue-zones/floors/${floor.id}/zones`, json(token, "POST", { name: "Hall A" }))).json()).zone;
  assert.equal((await fetch(`${baseUrl}/api/venue-zones/zones/${zone.id}`, json(token, "DELETE"))).status, 204);

  const hidden = (await (await fetch(`${baseUrl}/api/venues/${venue.id}`, json(token, "GET"))).json()).venue;
  assert.equal(hidden.buildings[0].floors[0].zones.length, 0);
  const shown = (await (await fetch(`${baseUrl}/api/venues/${venue.id}?includeArchived=1`, json(token, "GET"))).json()).venue;
  assert.equal(shown.buildings[0].floors[0].zones[0].status, "archived");

  assert.equal((await fetch(`${baseUrl}/api/venues/${venue.id}`, json(token, "DELETE"))).status, 204);
  const active = (await (await fetch(`${baseUrl}/api/venues?status=active&pageSize=100`, json(token, "GET"))).json()).venues;
  assert.ok(!active.some((v: { id: string }) => v.id === venue.id));
  const archived = (await (await fetch(`${baseUrl}/api/venues?status=archived&pageSize=100`, json(token, "GET"))).json()).venues;
  assert.ok(archived.some((v: { id: string }) => v.id === venue.id));
  assert.equal((await fetch(`${baseUrl}/api/venues/${venue.id}/restore`, json(token, "POST", {}))).status, 200);
});
