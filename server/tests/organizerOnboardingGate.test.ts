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

test("an organizer who finishes the required onboarding steps without a logo, cover or website can create events", async () => {
  const signup = await fetch(baseUrl + "/api/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": "onboarding-nobrand-" + ts },
    body: JSON.stringify({ email: `onboarding-nobrand-${ts}@example.com`, password: "TestPassword123!", fullName: "No Brand Org", userType: "organizer" }),
  }).then((r) => r.json());
  assert.ok(signup.token, JSON.stringify(signup));
  const headers = { "Content-Type": "application/json", Authorization: "Bearer " + signup.token, ...ENFORCE };

  // Exactly what the onboarding screen asks for; logo, cover image and website are optional there.
  const profile = await fetch(baseUrl + "/api/organizer/profile", {
    method: "PUT",
    headers,
    body: JSON.stringify({
      name: "No Brand Events", businessType: "LLP", address: "12 Ashram Road", city: "Ahmedabad", state: "Gujarat", country: "India",
      description: "We run trade fairs.", slug: `no-brand-${ts}`, insightsSkipped: true,
    }),
  });
  assert.equal(profile.status, 200, await profile.clone().text());

  const me = await fetch(baseUrl + "/api/auth/me", { headers }).then((r) => r.json());
  assert.equal(me.user.onboarding.completed, true);

  const created = await fetch(baseUrl + "/api/events", {
    method: "POST",
    headers,
    body: JSON.stringify({ eventType: "CONFERENCE", title: "No brand conf", status: "DRAFT" }),
  });
  assert.notEqual(created.status, 403, await created.clone().text());
});
