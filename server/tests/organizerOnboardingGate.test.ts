import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

// Regression (BUG-03): the UI sends a new organizer to /onboarding, but the API let them create and publish
// events directly. The server must refuse until onboarding is complete.

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
let organizerId: string | null = null;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await stop();
});

const ENFORCE = { "X-Test-Enforce-Onboarding": "1" };

test("an organizer who has not finished onboarding cannot create or publish events through the API", async () => {
  const signup = await fetch(baseUrl + "/api/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": "onboarding-gate-" + ts },
    body: JSON.stringify({ email: `onboarding-gate-${ts}@example.com`, password: "TestPassword123!", fullName: "Gate Org", userType: "organizer" }),
  }).then((r) => r.json());
  assert.ok(signup.token, JSON.stringify(signup));
  organizerId = signup.user.roles.organizer[0].organizerId;
  assert.equal(signup.user.onboarding.required, true);
  const headers = { "Content-Type": "application/json", Authorization: "Bearer " + signup.token, ...ENFORCE };
  const eventBody = { name: "Gate expo", status: "live", venue: "Hall", city: "Pune", startDate: "2027-05-01", endDate: "2027-05-02" };

  const exhibition = await fetch(baseUrl + "/api/exhibitions", { method: "POST", headers, body: JSON.stringify(eventBody) });
  assert.equal(exhibition.status, 403);
  assert.equal((await exhibition.json()).code, "ONBOARDING_REQUIRED");

  const conference = await fetch(baseUrl + "/api/events", {
    method: "POST",
    headers,
    body: JSON.stringify({ eventType: "CONFERENCE", title: "Gate conf", startDate: "2027-05-01", endDate: "2027-05-02", city: "Pune", venue: "Hall" }),
  });
  assert.equal(conference.status, 403);
  assert.equal((await conference.json()).code, "ONBOARDING_REQUIRED");

  // Once onboarding is complete the same requests are allowed.
  await prisma.organizer.update({ where: { id: organizerId! }, data: { onboardingActivatedAt: new Date() } });
  const allowed = await fetch(baseUrl + "/api/exhibitions", { method: "POST", headers, body: JSON.stringify(eventBody) });
  assert.equal(allowed.status, 201, await allowed.clone().text());
  const draftConf = await fetch(baseUrl + "/api/events", {
    method: "POST",
    headers,
    body: JSON.stringify({ eventType: "CONFERENCE", title: "Gate conf", startDate: "2027-05-01", endDate: "2027-05-02", city: "Pune", venue: "Hall" }),
  });
  // The Free plan allows one event, so a plan-limit 409 is acceptable here; the point is it is no longer 403.
  assert.notEqual(draftConf.status, 403);
});
