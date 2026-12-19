import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer } from "./helpers/entitlementFixtures";

// A brand-new exhibitor's first steps: the dashboard reads "no business yet" without an
// error, and a business must carry a real name before it can apply anywhere, because
// organizers see that name on every application.

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const userIds: string[] = [];
const organizerIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  for (const organizerId of organizerIds) {
    await prisma.organizer.update({ where: { id: organizerId }, data: { suspended: true } }).catch(() => undefined);
  }
  await stop();
});

async function signup(label: string, companyName?: string) {
  const res = await fetch(baseUrl + "/api/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": "business-name-" + label + "-" + ts },
    body: JSON.stringify({
      email: "business-name-" + label + "-" + ts + "@example.com",
      password: "TestPassword123!",
      fullName: "Business Name " + label,
      userType: "exhibitor",
      ...(companyName ? { companyName } : {}),
    }),
  });
  const body = await res.json() as { token: string; user: { id: string } };
  assert.equal(res.status, 201, JSON.stringify(body));
  userIds.push(body.user.id);
  return { token: body.token, userId: body.user.id };
}

const asJson = (token: string) => ({ "Content-Type": "application/json", Authorization: "Bearer " + token });

test("a new exhibitor with no business yet reads business: null instead of an access error", async () => {
  const exhibitor = await signup("no-business");
  const response = await fetch(baseUrl + "/api/business", { headers: asJson(exhibitor.token) });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.business, null);
  // Reading creates nothing.
  assert.equal(await prisma.exhibitorBusiness.count({ where: { ownerId: exhibitor.userId } }), 0);
});

test("a visitor still cannot read the exhibitor business route", async () => {
  const res = await fetch(baseUrl + "/api/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": "business-name-visitor-" + ts },
    body: JSON.stringify({ email: "business-name-visitor-" + ts + "@example.com", password: "TestPassword123!", fullName: "Visitor", userType: "visitor" }),
  });
  const visitor = await res.json() as { token: string; user: { id: string } };
  userIds.push(visitor.user.id);
  const response = await fetch(baseUrl + "/api/business", { headers: asJson(visitor.token) });
  assert.equal(response.status, 403);
});

test("a business without a name cannot apply to an exhibition until it is named", async () => {
  const org = await bootstrapOrganizer(baseUrl, "business-name-org", ts);
  organizerIds.push(org.organizerId);
  const exhibitor = await signup("nameless");

  const refused = await fetch(baseUrl + "/api/exhibitor/participations", {
    method: "POST",
    headers: asJson(exhibitor.token),
    body: JSON.stringify({ exhibitionId: org.firstExhibitionId }),
  });
  const refusedBody = await refused.json();
  assert.equal(refused.status, 422, JSON.stringify(refusedBody));
  assert.equal(refusedBody.code, "BUSINESS_NAME_REQUIRED");
  assert.equal(await prisma.exhibitionExhibitor.count({ where: { exhibitionId: org.firstExhibitionId, business: { ownerId: exhibitor.userId } } }), 0);

  // A blank name does not count, and cannot be saved either.
  const blank = await fetch(baseUrl + "/api/business", { method: "PUT", headers: asJson(exhibitor.token), body: JSON.stringify({ companyName: "   " }) });
  assert.equal(blank.status, 400);

  const named = await fetch(baseUrl + "/api/business", { method: "PUT", headers: asJson(exhibitor.token), body: JSON.stringify({ companyName: "Sharma Textiles" }) });
  assert.equal(named.status, 200, await named.text());

  const applied = await fetch(baseUrl + "/api/exhibitor/participations", {
    method: "POST",
    headers: asJson(exhibitor.token),
    body: JSON.stringify({ exhibitionId: org.firstExhibitionId }),
  });
  const appliedBody = await applied.json();
  assert.equal(applied.status, 201, JSON.stringify(appliedBody));
});

test("a business without a name cannot apply to a non-exhibition event either", async () => {
  const org = await bootstrapOrganizer(baseUrl, "business-name-event-org", ts);
  organizerIds.push(org.organizerId);
  const event = await prisma.event.create({
    data: {
      organizerId: org.organizerId,
      ownerId: org.userId,
      title: "Business Name Conference " + ts,
      eventType: "CONFERENCE",
      status: "PUBLISHED",
      visibility: "public",
      startDate: new Date(Date.now() + 7 * 86400000),
      endDate: new Date(Date.now() + 8 * 86400000),
      venue: "Test Venue",
      city: "Test City",
    },
    select: { id: true },
  });
  const enabled = await fetch(baseUrl + `/api/events/${event.id}/modules/EXHIBITORS`, {
    method: "PUT",
    headers: asJson(org.token),
    body: JSON.stringify({ enabled: true }),
  });
  assert.equal(enabled.status, 200, await enabled.text());
  const exhibitor = await signup("nameless-event");
  // Give the account its (nameless) business, as the dashboard's first visit does.
  await fetch(baseUrl + "/api/onboarding", { headers: asJson(exhibitor.token) });

  const refused = await fetch(baseUrl + "/api/event-exhibitor-participations", {
    method: "POST",
    headers: asJson(exhibitor.token),
    body: JSON.stringify({ eventId: event.id }),
  });
  const refusedBody = await refused.json();
  assert.equal(refused.status, 422, JSON.stringify(refusedBody));
  assert.equal(refusedBody.code, "BUSINESS_NAME_REQUIRED");

  const named = await signup("named-event", "Named Event Exhibits");
  const applied = await fetch(baseUrl + "/api/event-exhibitor-participations", {
    method: "POST",
    headers: asJson(named.token),
    body: JSON.stringify({ eventId: event.id }),
  });
  assert.equal(applied.status, 201, await applied.text());
});
