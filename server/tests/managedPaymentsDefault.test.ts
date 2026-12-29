import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { getOrganizerBalance, isManagedCollection } from "../src/lib/organizerLedger";
import { startTestServer } from "./helpers/testServer";
import { applyAsExhibitor, approveParticipation, bootstrapOrganizer, cleanupOrganizers, createStall } from "./helpers/entitlementFixtures";
import { initiatePayment, selectStall } from "./helpers/phase21bFixtures";

/**
 * "ExhibitTix collects, then pays the organizer" is how a new organizer is paid (decided 2026-12-29). An organizer
 * must not be able to add money to that balance by saying a payment arrived, because only our own gateway knows.
 */

const ts = Date.now();
const organizerIds: string[] = [];
let baseUrl: string;
let stop: () => Promise<void>;
let original: { managedPaymentsEnabled: boolean } | null = null;

const setSwitch = (managedPaymentsEnabled: boolean) =>
  prisma.platformSettings.upsert({ where: { id: "singleton" }, update: { managedPaymentsEnabled }, create: { id: "singleton", managedPaymentsEnabled } });

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  original = await prisma.platformSettings.findUnique({ where: { id: "singleton" }, select: { managedPaymentsEnabled: true } });
  await setSwitch(true);
});

after(async () => {
  try {
    if (original) await setSwitch(original.managedPaymentsEnabled);
    else await prisma.platformSettings.deleteMany({ where: { id: "singleton" } });
    await prisma.organizerLedgerEntry.deleteMany({ where: { organizerId: { in: organizerIds } } });
    await prisma.organizerPaymentAccount.deleteMany({ where: { organizerId: { in: organizerIds } } });
    await cleanupOrganizers(organizerIds);
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

const call = (token: string, method: string, path: string, body?: unknown) =>
  fetch(`${baseUrl}${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });

async function newOrganizer(label: string, offset: number) {
  const organizer = await bootstrapOrganizer(baseUrl, `managed-default-${label}`, ts + offset);
  organizerIds.push(organizer.organizerId);
  return organizer;
}

const modeOf = async (id: string) => (await prisma.organizer.findUniqueOrThrow({ where: { id }, select: { paymentCollectionMode: true } })).paymentCollectionMode;

test("an organizer cannot mark a stall payment ExhibitTix collects as paid, so no unpaid money reaches their balance", async () => {
  const organizer = await newOrganizer("gap", 1);
  await prisma.organizer.update({ where: { id: organizer.organizerId }, data: { paymentCollectionMode: "PLATFORM_MANAGED" } });
  const exhibitor = await applyAsExhibitor(baseUrl, organizer.firstExhibitionId, "managed-default-exhibitor", ts + 1);
  await approveParticipation(baseUrl, organizer.token, organizer.firstExhibitionId, exhibitor.participationId);
  const stall = await createStall(baseUrl, organizer.token, organizer.firstExhibitionId, 2500);
  assert.equal((await selectStall(baseUrl, exhibitor.token, exhibitor.participationId, stall.body.stall.id)).status, 200);
  const initiated = await initiatePayment(baseUrl, exhibitor.token, exhibitor.participationId);
  assert.equal(initiated.status, 201, JSON.stringify(initiated.body));
  const paymentId = initiated.body.payment.id as string;

  const response = await call(organizer.token, "PATCH", `/api/organizer/payments/${paymentId}`, { status: "paid", gateway: "manual", gatewayRefId: `made-up-${ts}` });
  const balance = await getOrganizerBalance(organizer.organizerId);
  assert.equal(balance.available + balance.pending, 0, "nobody paid, so nothing may be owed to the organizer");
  assert.equal(response.status, 409, await response.clone().text());
  assert.equal(((await response.json()) as { code: string }).code, "COLLECTED_BY_EXHIBITTIX");
  assert.equal((await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } })).status, "created");
});

test("a new organizer starts with ExhibitTix collecting, and only while the platform switch is on", async () => {
  const organizer = await newOrganizer("start", 2);
  assert.equal(await modeOf(organizer.organizerId), "PLATFORM_MANAGED");
  assert.equal(await isManagedCollection(organizer.organizerId), true);
  await setSwitch(false);
  try {
    assert.equal(await isManagedCollection(organizer.organizerId), false);
  } finally {
    await setSwitch(true);
  }
});

test("connecting their own Razorpay account means their own account collects, also when the switch is turned on later", async () => {
  const organizer = await newOrganizer("own", 3);
  await setSwitch(false);
  try {
    const connected = await call(organizer.token, "PUT", `/api/organizer/payment-account/${organizer.organizerId}`, { keyId: "rzp_live_Default12345", keySecret: "s3cretKeyValue1234", webhookSecret: "webhookSecret1234" });
    assert.equal(connected.status, 201, await connected.clone().text());
  } finally {
    await setSwitch(true);
  }
  assert.equal(await modeOf(organizer.organizerId), "OWN_GATEWAY");
  assert.equal(await isManagedCollection(organizer.organizerId), false);

  // Their later choice wins, and saving new keys for the same account does not undo it.
  assert.equal((await call(organizer.token, "PUT", `/api/organizer/payouts/${organizer.organizerId}/mode`, { mode: "PLATFORM_MANAGED" })).status, 200);
  const again = await call(organizer.token, "PUT", `/api/organizer/payment-account/${organizer.organizerId}`, { keyId: "rzp_live_Default12345", keySecret: "another-secret-1234", webhookSecret: "webhookSecret1234" });
  assert.equal(again.status, 200, await again.clone().text());
  assert.equal(await modeOf(organizer.organizerId), "PLATFORM_MANAGED");
});

test("the dashboard asks for a payment setup only when ExhibitTix is not collecting", async () => {
  const organizer = await newOrganizer("attention", 4);
  await prisma.event.create({ data: { organizerId: organizer.organizerId, ownerId: organizer.userId, eventType: "CONFERENCE", title: `Managed default ${ts}`, status: "PUBLISHED" } });
  const asks = async () => {
    const response = await call(organizer.token, "GET", "/api/organizer/analytics/attention");
    assert.equal(response.status, 200, await response.clone().text());
    return ((await response.json()) as { items: { id: string }[] }).items.some((item) => item.id === "payment-account");
  };
  assert.equal(await asks(), false);
  await setSwitch(false);
  try {
    assert.equal(await asks(), true);
  } finally {
    await setSwitch(true);
  }
});
