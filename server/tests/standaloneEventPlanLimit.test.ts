import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { getOrganizerEntitlement } from "../src/lib/entitlementService";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, setSubscription, cleanupOrganizers } from "./helpers/entitlementFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

async function createStandalone(token: string, title: string) {
  const res = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Test-Enforce-Plan-Limits": "1" },
    body: JSON.stringify({ eventType: "CONFERENCE", title, status: "DRAFT", visibility: "public" }),
  });
  return { status: res.status, body: await res.json() };
}

test("standalone Universal Events count toward plan.eventLimit (Growth bought with 5 events: 5 active incl. exhibitions)", async () => {
  const { organizerId, token } = await bootstrapOrganizer(baseUrl, "standalone-limit", ts);
  organizerIds.push(organizerId);
  await setSubscription(organizerId, "growth", "active", 5);

  // bootstrap already created 1 exhibition, so 4 standalone events fit.
  for (let i = 0; i < 4; i++) {
    const r = await createStandalone(token, `Conf ${i} ${ts}`);
    assert.equal(r.status, 201, JSON.stringify(r.body));
  }
  const blocked = await createStandalone(token, `Conf over ${ts}`);
  assert.equal(blocked.status, 409, JSON.stringify(blocked.body));
  assert.equal(blocked.body.error.code, "PLAN_LIMIT_EXCEEDED");
  assert.equal(blocked.body.error.currentUsage, 5);
  assert.equal(blocked.body.error.limit, 5);

  const standaloneCount = await prisma.event.count({ where: { organizerId, exhibition: { is: null } } });
  assert.equal(standaloneCount, 4, "the blocked request must not create an Event");
});

test("completing a standalone event frees its slot", async () => {
  const { organizerId, token } = await bootstrapOrganizer(baseUrl, "standalone-complete", ts);
  organizerIds.push(organizerId);
  await setSubscription(organizerId, "growth", "active", 5);
  const created: string[] = [];
  for (let i = 0; i < 4; i++) {
    const r = await createStandalone(token, `Fill ${i} ${ts}`);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    created.push(r.body.event.id);
  }
  assert.equal((await createStandalone(token, `Over ${ts}`)).status, 409);
  await prisma.event.update({ where: { id: created[0] }, data: { status: "COMPLETED" } });
  const after = await createStandalone(token, `After ${ts}`);
  assert.equal(after.status, 201, JSON.stringify(after.body));
});

test("organizer usage summary counts standalone events as active events", async () => {
  const { organizerId, token } = await bootstrapOrganizer(baseUrl, "standalone-usage", ts);
  organizerIds.push(organizerId);
  await setSubscription(organizerId, "growth", "active", 5);
  assert.equal((await createStandalone(token, `Usage ${ts}`)).status, 201);
  const summary = await getOrganizerEntitlement(organizerId);
  const usage = summary.usage.find((u) => u.resource === "exhibition");
  assert.equal(usage?.currentUsage, 2, "1 exhibition + 1 standalone event");
});

test("a Starter trial organizer gets one free event in total: a standalone event after the first exhibition is blocked", async () => {
  const { organizerId, token } = await bootstrapOrganizer(baseUrl, "standalone-trial", ts);
  organizerIds.push(organizerId);
  // New organizers start on Free now; legacy Starter trials keep the one-event-ever rule.
  await setSubscription(organizerId, "starter", "trialing");
  const blocked = await createStandalone(token, `Trial event ${ts}`);
  assert.equal(blocked.status, 409, JSON.stringify(blocked.body));
  assert.equal(blocked.body.error.code, "PLAN_LIMIT_EXCEEDED");
  assert.equal(blocked.body.error.plan, "Starter");
  assert.equal(await prisma.event.count({ where: { organizerId, exhibition: { is: null } } }), 0);
});
