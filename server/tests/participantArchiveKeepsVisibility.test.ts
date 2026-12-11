import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await stop();
  await prisma.$disconnect();
});

async function bootstrap(label: string) {
  const signup = await fetch(baseUrl + "/api/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": "archive-visibility-" + label },
    body: JSON.stringify({ email: `archive-visibility-${label}-${ts}@example.com`, password: "TestPassword123!", fullName: "Archive " + label, userType: "exhibitor" }),
  });
  const token = (await signup.json()).token as string;
  const res = await fetch(baseUrl + "/api/exhibitions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify({ name: `Archive visibility ${label} ${ts}`, status: "draft", visibility: "public", ticketTypes: [], stalls: [] }),
  });
  const eventId = (await res.json()).exhibition.eventId as string;
  const call = async (method: string, path: string, body?: unknown) =>
    fetch(`${baseUrl}/api/events/${eventId}${path}`, {
      method,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  for (const module of ["PARTICIPANTS", "SPEAKERS", "SPONSORS", "VENDORS", "PARTNERS"]) {
    assert.equal((await call("PUT", `/modules/${module}`, { enabled: true })).status, 200, module);
  }
  return { eventId, call };
}

test("archiving hides a participant, and restoring brings it back as it was (public stays public)", async () => {
  const { call } = await bootstrap("restore");
  const routes = [
    ["speakers", "speaker"],
    ["sponsors", "sponsor"],
    ["vendors", "vendor"],
    ["partners", "partner"],
    ["participants", "participant"],
  ] as const;

  for (const [route, key] of routes) {
    const body = route === "participants" ? { participantType: "CUSTOM", customType: "Judge", name: `Public ${key}` } : { name: `Public ${key}` };
    const created = await call("POST", `/${route}`, { ...body, isPublic: true });
    assert.equal(created.status, 201, route);
    const id = (await created.json())[key].id as string;

    assert.equal((await call("DELETE", `/${route}/${id}`)).status, 204, route);
    const archived = await prisma.eventParticipant.findUniqueOrThrow({ where: { id } });
    assert.equal(archived.status, "ARCHIVED", route);
    assert.ok(archived.archivedAt, route);

    assert.equal((await call("POST", `/${route}/${id}/restore`)).status, 200, route);
    const restored = await prisma.eventParticipant.findUniqueOrThrow({ where: { id } });
    assert.equal(restored.status, "ACTIVE", route);
    assert.equal(restored.isPublic, true, `${route}: a restored public participant is public again`);
  }
});

test("a private participant stays private through archive and restore", async () => {
  const { call } = await bootstrap("private");
  const created = await call("POST", "/speakers", { name: "Private speaker", isPublic: false });
  const id = (await created.json()).speaker.id as string;
  assert.equal((await call("DELETE", `/speakers/${id}`)).status, 204);
  assert.equal((await call("POST", `/speakers/${id}/restore`)).status, 200);
  assert.equal((await prisma.eventParticipant.findUniqueOrThrow({ where: { id } })).isPublic, false);
});
