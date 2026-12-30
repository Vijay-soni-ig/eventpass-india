import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { applyAsExhibitor, bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await prisma.event.deleteMany({ where: { organizerId: { in: organizerIds }, title: { startsWith: "Attention " } } });
  await cleanupOrganizers(organizerIds);
  await stop();
});

type Item = { id: string; severity: string; title: string; actionHref: string };

async function attention(token: string) {
  const response = await fetch(`${baseUrl}/api/organizer/analytics/attention`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(response.status, 200);
  return ((await response.json()) as { items: Item[] }).items;
}

const daysFromToday = (days: number) => {
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  return new Date(date.getTime() + days * 86400000);
};

test("organizer attention list shows only the caller's own actionable items", async () => {
  const a = await bootstrapOrganizer(baseUrl, "attention-a", ts);
  const b = await bootstrapOrganizer(baseUrl, "attention-b", ts);
  organizerIds.push(a.organizerId, b.organizerId);

  await applyAsExhibitor(baseUrl, b.firstExhibitionId, "attention-exhibitor", ts);
  const soonDraft = await prisma.event.create({
    data: { organizerId: b.organizerId, ownerId: b.userId, title: `Attention soon draft ${ts}`, eventType: "CONFERENCE", status: "DRAFT", visibility: "public", startDate: daysFromToday(5) },
  });
  const laterDraft = await prisma.event.create({
    data: { organizerId: b.organizerId, ownerId: b.userId, title: `Attention later draft ${ts}`, eventType: "CONFERENCE", status: "DRAFT", visibility: "public", startDate: daysFromToday(60) },
  });
  await prisma.event.create({
    data: { organizerId: b.organizerId, ownerId: b.userId, title: `Attention published ${ts}`, eventType: "CONFERENCE", status: "PUBLISHED", visibility: "public", startDate: daysFromToday(30) },
  });

  const bItems = await attention(b.token);
  const bIds = bItems.map((item) => item.id);
  assert.ok(bIds.includes("pending-applications"), JSON.stringify(bItems));
  assert.match(bItems.find((item) => item.id === "pending-applications")!.title, /^1 exhibitor application waiting/);
  assert.ok(bIds.includes(`draft-${soonDraft.id}`), "a draft starting within 14 days is flagged");
  assert.ok(!bIds.includes(`draft-${laterDraft.id}`), "a draft starting in 60 days is not flagged yet");
  assert.ok(bIds.includes("payment-account"), "published events without a connected payment account are flagged");
  assert.equal(bItems.find((item) => item.id === "payment-account")!.severity, "warning");

  // Taking payments on their own UPI also counts as a way to get paid.
  await prisma.organizerDirectPaymentSettings.create({ data: { organizerId: b.organizerId, enabled: true, upiId: "attention@upi", payeeName: "Attention" } });
  assert.ok(!(await attention(b.token)).some((item) => item.id === "payment-account"), "direct UPI is a way to get paid");
  await prisma.organizerDirectPaymentSettings.update({ where: { organizerId: b.organizerId }, data: { enabled: false } });
  assert.ok((await attention(b.token)).some((item) => item.id === "payment-account"), "a switched-off UPI is not");

  // Organizer A must not see anything that belongs to organizer B.
  const aIds = (await attention(a.token)).map((item) => item.id);
  assert.ok(!aIds.includes(`draft-${soonDraft.id}`));
  assert.ok(!aIds.includes("pending-applications"));

  // Once the application is handled the item disappears.
  await prisma.exhibitionExhibitor.updateMany({ where: { exhibitionId: b.firstExhibitionId, status: "applied" }, data: { status: "approved" } });
  assert.ok(!(await attention(b.token)).some((item) => item.id === "pending-applications"));
});

test("organizer attention list requires sign-in", async () => {
  const response = await fetch(`${baseUrl}/api/organizer/analytics/attention`);
  assert.equal(response.status, 401);
});
