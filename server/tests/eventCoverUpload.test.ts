import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { startTestServer } from "./helpers/testServer";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();

before(async () => { ({ baseUrl, stop } = await startTestServer()); });
after(async () => { await stop(); });

// A real 1x1 PNG: the upload middleware checks the bytes, not just the declared type.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

async function signup(label: string, userType: "exhibitor" | "visitor", bootstrap = true) {
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `ecu-${label}` },
    body: JSON.stringify({ email: `ecu-${label}-${ts}@example.com`, password: "TestPassword123!", fullName: `ECU ${label}`, userType }),
  });
  const { token } = await res.json();
  if (userType === "exhibitor" && bootstrap) {
    const boot = await fetch(`${baseUrl}/api/exhibitions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ name: `ECU bootstrap ${label} ${ts}`, status: "draft", visibility: "public", ticketTypes: [], stalls: [] }),
    });
    assert.equal(boot.status, 201);
  }
  return token as string;
}

function upload(token: string | null, bytes: Buffer, type: string, name: string) {
  const body = new FormData();
  body.append("cover", new Blob([bytes], { type }), name);
  return fetch(`${baseUrl}/api/events/cover`, { method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {}, body });
}

test("an organizer can upload an event cover and save it, plus use it as the SEO image", async () => {
  const token = await signup("org", "exhibitor");
  const res = await upload(token, PNG, "image/png", "cover.png");
  assert.equal(res.status, 201);
  const { url } = await res.json();
  assert.match(url, /event-covers\/[A-Za-z0-9._-]+\.png$/);

  const created = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ eventType: "CONFERENCE", title: `Cover ${ts}`, status: "DRAFT", coverImageUrl: url, seoImageUrl: url, seoTitle: "SEO title" }),
  });
  assert.equal(created.status, 201);
  const event = (await created.json()).event;
  assert.equal(event.coverImageUrl, url);
  assert.equal(event.seoImageUrl, url);

  // Removing the image sends an empty string.
  const cleared = await fetch(`${baseUrl}/api/events/${event.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ coverImageUrl: "", seoImageUrl: "" }),
  });
  assert.equal(cleared.status, 200);
  assert.equal((await cleared.json()).event.coverImageUrl, "");

  // A same-origin path that is not one of our event images is still refused as an SEO image.
  const bad = await fetch(`${baseUrl}/api/events/${event.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ seoImageUrl: "/uploads/exhibitor-documents/secret.pdf" }),
  });
  assert.equal(bad.status, 400);
});

test("event cover upload needs sign-in and an organizer role, and only accepts real images", async () => {
  assert.equal((await upload(null, PNG, "image/png", "cover.png")).status, 401);
  const visitor = await signup("visitor", "visitor");
  assert.equal((await upload(visitor, PNG, "image/png", "cover.png")).status, 403);
  const token = await signup("org2", "exhibitor");
  assert.equal((await upload(token, Buffer.from("not an image"), "image/png", "fake.png")).status, 400);
  assert.equal((await upload(token, Buffer.from("hello"), "text/plain", "a.txt")).status, 400);
});

test("an exhibition can be created with a cover and SEO details; the cover is mirrored and the SEO lands on its Event", async () => {
  // No bootstrap exhibition: the first exhibition is the one this test creates.
  const token = await signup("exh", "exhibitor", false);
  const sample = await signup("exh-up", "exhibitor");
  const { url } = await (await upload(sample, PNG, "image/png", "cover.png")).json();
  const res = await fetch(`${baseUrl}/api/exhibitions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ name: `Exh cover ${ts}`, status: "draft", visibility: "public", coverImageUrl: url, seoTitle: "Exhibition SEO title", seoDescription: "Exhibition SEO description", seoImageUrl: url, ticketTypes: [], stalls: [] }),
  });
  assert.equal(res.status, 201);
  const exhibition = (await res.json()).exhibition;
  assert.equal(exhibition.coverImageUrl, url);
  const event = (await (await fetch(`${baseUrl}/api/events/${exhibition.eventId ?? exhibition.event.id}`, { headers: { Authorization: `Bearer ${token}` } })).json()).event;
  assert.equal(event.coverImageUrl, url);
  assert.equal(event.seoTitle, "Exhibition SEO title");
  assert.equal(event.seoDescription, "Exhibition SEO description");
  assert.equal(event.seoImageUrl, url);

  const bad = await fetch(`${baseUrl}/api/exhibitions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ name: `Exh bad ${ts}`, coverImageUrl: "/uploads/exhibitor-documents/secret.pdf", ticketTypes: [], stalls: [] }),
  });
  assert.equal(bad.status, 400);
});

test("an exhibition's cover can be replaced and removed after creation, mirrored to its Event", async () => {
  const token = await signup("exh-edit", "exhibitor"); // the bootstrap exhibition is the one edited
  const { url } = await (await upload(token, PNG, "image/png", "cover.png")).json();
  const auth = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
  const { exhibitions } = await (await fetch(`${baseUrl}/api/exhibitions`, { headers: auth })).json();
  const exhibition = exhibitions.find((e: { name: string }) => e.name.startsWith("ECU bootstrap exh-edit"));
  assert.ok(exhibition);

  const set = await fetch(`${baseUrl}/api/exhibitions/${exhibition.id}`, { method: "PUT", headers: auth, body: JSON.stringify({ coverImageUrl: url }) });
  assert.equal(set.status, 200);
  assert.equal((await set.json()).exhibition.coverImageUrl, url);
  const eventId = exhibition.eventId;
  assert.equal((await (await fetch(`${baseUrl}/api/events/${eventId}`, { headers: auth })).json()).event.coverImageUrl, url);

  const link = await fetch(`${baseUrl}/api/exhibitions/${exhibition.id}`, { method: "PUT", headers: auth, body: JSON.stringify({ coverImageUrl: "https://example.com/cover.jpg" }) });
  assert.equal(link.status, 200);

  const removed = await fetch(`${baseUrl}/api/exhibitions/${exhibition.id}`, { method: "PUT", headers: auth, body: JSON.stringify({ coverImageUrl: "" }) });
  assert.equal(removed.status, 200);
  assert.equal((await removed.json()).exhibition.coverImageUrl, null);
  assert.equal((await (await fetch(`${baseUrl}/api/events/${eventId}`, { headers: auth })).json()).event.coverImageUrl, null);

  const bad = await fetch(`${baseUrl}/api/exhibitions/${exhibition.id}`, { method: "PUT", headers: auth, body: JSON.stringify({ coverImageUrl: "/uploads/exhibitor-documents/secret.pdf" }) });
  assert.equal(bad.status, 400);
});
