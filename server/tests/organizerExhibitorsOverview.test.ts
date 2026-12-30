import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, createExhibition, applyAsExhibitor, cleanupOrganizers, setSubscription } from "./helpers/entitlementFixtures";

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

type Overview = {
  exhibitions: { id: string; name: string }[];
  participants: { id: string; exhibitionId: string; exhibitionName: string; status: string; business: { companyName: string | null }; stalls: { id: string; code: string | null }[] }[];
};

const getOverview = async (token: string) => {
  const res = await fetch(`${baseUrl}/api/exhibitions/exhibitors`, { headers: { Authorization: `Bearer ${token}` } });
  return { status: res.status, body: (await res.json()) as Overview };
};

test("lists every exhibitor application across the organizer's exhibitions in one response", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "overview-owner", ts);
  organizerIds.push(owner.organizerId);
  await setSubscription(owner.organizerId, "growth-annual", "active"); // Free allows one active exhibition
  const second = await createExhibition(baseUrl, owner.token, `Overview second ${ts}`);
  assert.equal(second.status, 201, JSON.stringify(second.body));
  const secondId = second.body.exhibition.id as string;

  const first = await applyAsExhibitor(baseUrl, owner.firstExhibitionId, "overview-a", ts);
  const other = await applyAsExhibitor(baseUrl, secondId, "overview-b", ts);
  const stall = await prisma.stall.create({
    data: { exhibitionId: secondId, code: "Z-01", size: "3x3", price: 1000, status: "reserved", exhibitionExhibitorId: other.participationId },
  });

  const { status, body } = await getOverview(owner.token);
  assert.equal(status, 200);
  assert.deepEqual(body.exhibitions.map((e) => e.id).sort(), [owner.firstExhibitionId, secondId].sort());
  const byId = new Map(body.participants.map((p) => [p.id, p]));
  assert.equal(byId.size, 2);
  assert.equal(byId.get(first.participationId)?.exhibitionId, owner.firstExhibitionId);
  assert.equal(byId.get(first.participationId)?.status, "applied");
  assert.equal(byId.get(other.participationId)?.exhibitionName, `Overview second ${ts}`);
  assert.deepEqual(byId.get(other.participationId)?.stalls, [{ id: stall.id, code: "Z-01" }]);
  assert.ok(byId.get(other.participationId)?.business, "business is included");
});

test("never shows another organizer's exhibitors", async () => {
  const mine = await bootstrapOrganizer(baseUrl, "overview-mine", ts);
  const theirs = await bootstrapOrganizer(baseUrl, "overview-theirs", ts);
  organizerIds.push(mine.organizerId, theirs.organizerId);
  const foreign = await applyAsExhibitor(baseUrl, theirs.firstExhibitionId, "overview-foreign", ts);

  const { status, body } = await getOverview(mine.token);
  assert.equal(status, 200);
  assert.ok(!body.exhibitions.some((e) => e.id === theirs.firstExhibitionId));
  assert.ok(!body.participants.some((p) => p.id === foreign.participationId));
});

test("is not read as GET /:id and needs sign-in", async () => {
  const res = await fetch(`${baseUrl}/api/exhibitions/exhibitors`);
  assert.equal(res.status, 401);
});
