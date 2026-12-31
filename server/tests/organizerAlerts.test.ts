import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { NotificationType } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { applyAsExhibitor, approveParticipation, bootstrapOrganizer, cleanupOrganizers, createStall } from "./helpers/entitlementFixtures";
import { signupUser } from "./helpers/phase21bFixtures";
import { applyPaymentOutcome } from "../src/lib/paymentService";
import { collectDaySummaries, runOrganizerDailySummaryTick, runOrganizerStockAlertTick, summaryMessage, summaryWindow } from "../src/lib/organizerAlerts";
import { NOTIFICATION_EVENTS, getNotificationEvent } from "../src/lib/notificationEventRegistry";
import { NOTIFICATION_TEMPLATES } from "../src/lib/notificationTemplates";
import { absoluteLink, sendInApp } from "../src/lib/notificationProviders";
import { whatsAppReady } from "../src/lib/whatsappProvider";

const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
let organizer: Awaited<ReturnType<typeof bootstrapOrganizer>>;
let other: Awaited<ReturnType<typeof bootstrapOrganizer>>;
let finance: { userId: string; token: string };
let operations: { userId: string; token: string };
const userIds: string[] = [];
const paymentIds: string[] = [];

type Intent = { id: string; event_type: string; entity_id: string; payload: Record<string, unknown> };
const intentsFor = (organizerId: string) => prisma.$queryRaw<Intent[]>`
  SELECT id, event_type, entity_id, payload FROM notification_intents WHERE payload->>'organizerId' = ${organizerId} ORDER BY created_at ASC`;
const ofType = async (type: string) => (await intentsFor(organizer.organizerId)).filter((row) => row.event_type === type);
const recipients = async (intent: Intent) => getNotificationEvent(intent.event_type)!.resolveRecipients(intent.payload, intent.entity_id);

async function addMember(label: string, role: "finance" | "operations") {
  const user = await signupUser(baseUrl, `alerts-${label}-${ts}@example.com`, `Alerts ${label}`, "visitor");
  userIds.push(user.userId);
  await prisma.organizerMembership.create({ data: { organizerId: organizer.organizerId, userId: user.userId, role, status: "active" } });
  return user;
}

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  organizer = await bootstrapOrganizer(baseUrl, "alerts-a", ts);
  other = await bootstrapOrganizer(baseUrl, "alerts-b", ts);
  finance = await addMember("finance", "finance");
  operations = await addMember("operations", "operations");
});

after(async () => {
  try {
    for (const id of [organizer?.organizerId, other?.organizerId].filter(Boolean)) {
      await prisma.$executeRaw`DELETE FROM notification_deliveries WHERE intent_id IN (SELECT id FROM notification_intents WHERE payload->>'organizerId' = ${id})`;
      await prisma.$executeRaw`DELETE FROM notification_intents WHERE payload->>'organizerId' = ${id}`;
    }
    await prisma.$executeRaw`DELETE FROM notification_channel_preferences WHERE user_id = ANY(${[...userIds, organizer?.userId]}::text[])`;
    await cleanupOrganizers([organizer?.organizerId, other?.organizerId].filter(Boolean));
    await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("organizerAlerts cleanup failed", error);
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

test("every notice shown in the app can be saved there", async () => {
  const saved = new Set<string>(Object.values(NotificationType));
  const missing = Object.keys(NOTIFICATION_EVENTS).filter((type) => NOTIFICATION_TEMPLATES[type]?.channels.includes("IN_APP") && !saved.has(type));
  assert.deepEqual(missing, []);
  const result = await sendInApp({
    recipientUserId: finance.userId, notificationType: "EVENT_TICKET_TAKEN_BACK", entityType: "EventTicket", entityId: "t", sourceVersion: `alerts-${ts}`,
    content: { title: "t", body: "b", actionUrl: "/my-tickets" },
  });
  assert.equal(result.success, true, result.error);
});

test("a link in an email carries the address of the site", () => {
  const saved = process.env.APP_BASE_URL;
  process.env.APP_BASE_URL = "https://app.example.com/";
  try {
    assert.equal(absoluteLink("/organizer/payments"), "https://app.example.com/organizer/payments");
  } finally {
    if (saved === undefined) delete process.env.APP_BASE_URL; else process.env.APP_BASE_URL = saved;
  }
});

test("WhatsApp is offered only once it is set up, and organizer alerts can share one template", () => {
  const names = ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_TEMPLATE_ORGANIZER_ALERT"] as const;
  const saved = names.map((name) => process.env[name]);
  try {
    names.forEach((name) => delete process.env[name]);
    assert.equal(whatsAppReady("ORGANIZER_STALL_PAID"), false);
    names.forEach((name) => { process.env[name] = "x"; });
    assert.equal(whatsAppReady("ORGANIZER_STALL_PAID"), true);
    assert.equal(whatsAppReady("EVENT_REMINDER_MORNING"), false, "a visitor notice never borrows the organizer template");
  } finally {
    names.forEach((name, i) => { if (saved[i] === undefined) delete process.env[name]; else process.env[name] = saved[i]; });
  }
});

test("a paid stall alerts the people who see payments, once, and nobody else", async () => {
  const exhibitionId = organizer.firstExhibitionId;
  const exhibitor = await applyAsExhibitor(baseUrl, exhibitionId, "alerts-exh", ts, true);
  const [application] = await ofType("EXHIBITOR_APPLICATION_SUBMITTED");
  assert.ok(application);
  const appRecipients = await recipients(application);
  assert.ok(appRecipients.some((r) => r.userId === operations.userId));
  assert.ok(!appRecipients.some((r) => r.userId === finance.userId || r.userId === other.userId));
  assert.deepEqual(appRecipients[0].channels, ["IN_APP", "EMAIL"]);

  assert.equal((await approveParticipation(baseUrl, organizer.token, exhibitionId, exhibitor.participationId)).status, 200);
  const stallId = (await createStall(baseUrl, organizer.token, exhibitionId, 4500)).body.stall.id as string;
  await prisma.stall.update({ where: { id: stallId }, data: { status: "reserved", exhibitionExhibitorId: exhibitor.participationId, reservedAt: new Date(), code: "A-12" } });
  await prisma.exhibitionExhibitor.update({ where: { id: exhibitor.participationId }, data: { status: "payment_pending" } });
  const pricing = await prisma.pricingVersion.findFirstOrThrow();
  const payment = await prisma.payment.create({ data: { amount: 45000, baseAmount: 45000, organizerAmount: 45000, pricingVersionId: pricing.id, provider: "mock", providerOrderId: `alerts-${ts}` } });
  paymentIds.push(payment.id);
  await prisma.stallBooking.create({ data: { stallId, exhibitionId, exhibitionExhibitorId: exhibitor.participationId, buyerUserId: exhibitor.userId, amountPaid: 45000, paymentId: payment.id } });

  // The same webhook, twice at once and once later.
  await Promise.all([1, 2].map(() => applyPaymentOutcome(payment.id, "paid", { providerPaymentId: `pay-alerts-${ts}` })));
  await applyPaymentOutcome(payment.id, "paid", { providerPaymentId: `pay-alerts-${ts}` });
  const paid = await ofType("ORGANIZER_STALL_PAID");
  assert.equal(paid.length, 1);
  assert.equal(paid[0].payload.title, "Stall A-12 is paid");
  assert.match(String(paid[0].payload.message), /paid ₹45,000 for stall A-12/);
  const ids = (await recipients(paid[0])).map((r) => r.userId);
  assert.deepEqual(ids.sort(), [organizer.userId, finance.userId].sort(), "operations cannot see payments, and another organizer never does");

  // Opting in with a number adds WhatsApp for that person only.
  await prisma.whatsAppConsent.create({ data: { userId: finance.userId, phoneE164: "919900000000", status: "OPTED_IN", source: "test", consentText: "test consent" } });
  const withWhatsApp = await recipients(paid[0]);
  assert.ok(withWhatsApp.find((r) => r.userId === finance.userId)!.channels.includes("WHATSAPP"));
  assert.ok(!withWhatsApp.find((r) => r.userId === organizer.userId)!.channels.includes("WHATSAPP"));
});

test("a suspended organizer or a removed member gets nothing", async () => {
  const [paid] = await ofType("ORGANIZER_STALL_PAID");
  await prisma.organizerMembership.updateMany({ where: { userId: finance.userId }, data: { status: "invited" } });
  assert.deepEqual((await recipients(paid)).map((r) => r.userId), [organizer.userId]);
  await prisma.organizer.update({ where: { id: organizer.organizerId }, data: { suspended: true } });
  assert.deepEqual(await recipients(paid), []);
  await prisma.organizer.update({ where: { id: organizer.organizerId }, data: { suspended: false } });
  await prisma.organizerMembership.updateMany({ where: { userId: finance.userId }, data: { status: "active" } });
});

async function buyTickets(quantity: number, amount: number, key: string, createdAt = new Date()) {
  const event = await prisma.event.findFirstOrThrow({ where: { exhibition: { id: organizer.firstExhibitionId } }, select: { id: true } });
  const type = await prisma.eventTicketType.findFirstOrThrow({ where: { eventId: event.id } });
  const pricing = await prisma.pricingVersion.findFirstOrThrow();
  const payment = await prisma.payment.create({ data: { amount, baseAmount: amount, organizerAmount: amount, pricingVersionId: pricing.id, provider: "mock", providerOrderId: `alerts-${key}-${ts}` } });
  paymentIds.push(payment.id);
  const order = await prisma.eventTicketOrder.create({ data: { eventId: event.id, userId: finance.userId, paymentId: payment.id, quantity, subtotal: amount, totalAmount: amount, createdAt } });
  await prisma.eventTicketReservation.create({ data: { eventTicketTypeId: type.id, eventId: event.id, userId: finance.userId, attendeeName: "Alerts Buyer", attendeeEmail: `alerts-buyer-${ts}@example.com`, quantity, unitPrice: amount / quantity, expiresAt: new Date(Date.now() + 600_000), orderId: order.id } });
  await applyPaymentOutcome(payment.id, "paid", { providerPaymentId: `pay-alerts-${key}-${ts}` });
  return { order, type, eventId: event.id };
}

test("ticket sales alert only a team that asked for it", async () => {
  await buyTickets(2, 500, "one");
  assert.equal((await ofType("ORGANIZER_TICKET_SOLD")).length, 0);
  const settings = await fetch(`${baseUrl}/api/notifications/channel-preferences`, { headers: { Authorization: `Bearer ${organizer.token}` } }).then((r) => r.json());
  const pref = (type: string) => settings.preferences.find((p: { eventType: string; channel: string }) => p.eventType === type && p.channel === "IN_APP").enabled;
  assert.equal(pref("ORGANIZER_TICKET_SOLD"), false);
  assert.equal(pref("ORGANIZER_STALL_PAID"), true);
  assert.ok(settings.catalog.find((c: { eventType: string }) => c.eventType === "ORGANIZER_DAILY_SUMMARY").main);

  const put = await fetch(`${baseUrl}/api/notifications/channel-preferences`, {
    method: "PUT", headers: { Authorization: `Bearer ${organizer.token}`, "Content-Type": "application/json" }, body: JSON.stringify({ eventType: "ORGANIZER_TICKET_SOLD", channel: "IN_APP", enabled: true }),
  });
  assert.equal(put.status, 200);
  await buyTickets(3, 750, "two");
  const sold = await ofType("ORGANIZER_TICKET_SOLD");
  assert.equal(sold.length, 1);
  assert.equal(sold[0].payload.title, "3 tickets sold");
  assert.match(String(sold[0].payload.message), /₹750/);
});

test("low stock is told once per level, and again after more is added", async () => {
  const { type } = await buyTickets(1, 100, "three");
  const tick = () => runOrganizerStockAlertTick(new Date(), { force: true, organizerId: organizer.organizerId });
  assert.equal(await tick(), 0, "6 of 100 sold is not low");
  await prisma.eventTicketType.update({ where: { id: type.id }, data: { capacity: 7 } });
  assert.equal(await tick(), 1);
  assert.equal(await tick(), 0);
  assert.equal((await ofType("ORGANIZER_TICKETS_LOW"))[0].payload.title, "Only 1 ticket left");
  await prisma.eventTicketType.update({ where: { id: type.id }, data: { capacity: 6 } });
  assert.equal(await tick(), 1);
  assert.match(String((await ofType("ORGANIZER_TICKETS_LOW"))[1].payload.title), /is sold out$/);
  await prisma.eventTicketType.update({ where: { id: type.id }, data: { capacity: 100 } });
  assert.equal(await tick(), 0);

  await prisma.stall.createMany({ data: Array.from({ length: 11 }, (_, i) => ({ exhibitionId: organizer.firstExhibitionId, code: `L-${i}`, status: i === 0 ? ("available" as const) : ("sold" as const) })) });
  assert.equal(await tick(), 1);
  const [stalls] = await ofType("ORGANIZER_STALLS_LOW");
  assert.match(String(stalls.payload.title), /^Only 1 stall left at /);
  assert.ok(!(await recipients(stalls)).some((r) => r.userId === finance.userId));
});

test("the daily summary adds up, goes out once after 09:00, and skips a quiet day", async () => {
  const day = (await collectDaySummaries(new Date(ts - 60_000), new Date(Date.now() + 60_000))).get(organizer.organizerId)!;
  assert.deepEqual([day.tickets, day.stalls, day.applications, day.sales.get("INR")], [6, 1, 1, 46350]);
  assert.equal(summaryMessage(day), "6 tickets sold, 1 stall booked, 1 new exhibitor application. Sales: ₹46,350, before refunds and fees.");

  assert.equal(summaryWindow(new Date("2026-12-29T03:29:00Z")), null, "08:59 in India");
  const window = summaryWindow(new Date("2026-12-29T03:30:00Z"))!;
  assert.deepEqual([window.day, window.from.toISOString(), window.to.toISOString()], ["2026-12-28", "2026-12-27T18:30:00.000Z", "2026-12-28T18:30:00.000Z"]);

  // Noon tomorrow in India, whose day has already turned when the UTC day has 5.5 hours left.
  const tomorrowNoon = new Date(Date.now() + (24 + 5.5) * 60 * 60_000);
  tomorrowNoon.setUTCHours(6, 30, 0, 0);
  const now = new Date(Math.max(tomorrowNoon.getTime(), ts + 12 * 60 * 60_000));
  await runOrganizerDailySummaryTick(now, { force: true });
  await runOrganizerDailySummaryTick(now, { force: true });
  assert.equal((await ofType("ORGANIZER_DAILY_SUMMARY")).length, 1);
  assert.equal((await intentsFor(other.organizerId)).filter((row) => row.event_type === "ORGANIZER_DAILY_SUMMARY").length, 0);
});
