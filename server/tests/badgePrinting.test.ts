import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { isCompanyQuestion, renderBadgesPdf } from "../src/lib/badgePdf";

/**
 * Name badges at the door: one ticket's badge right after check-in, or a batch on A4 sheets. Only live tickets of
 * the organizer's own event, with the Check-in module on; the company comes from a checkout question.
 */

const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const eventIds: string[] = [];
const userIds: string[] = [];
let organizerToken: string;
let eventId: string;
let vipTypeId: string;
const tickets: Record<string, string> = {};

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const organizer = await bootstrapOrganizer(baseUrl, "badges", ts);
  organizerIds.push(organizer.organizerId);
  userIds.push(organizer.userId);
  organizerToken = organizer.token;
  const event = await prisma.event.create({
    data: {
      organizerId: organizer.organizerId, ownerId: organizer.userId, eventType: "CONFERENCE", title: `Badge Summit ${ts}`, status: "PUBLISHED", visibility: "public",
      startDate: new Date(), endDate: new Date(),
      moduleEnablements: { create: [{ moduleType: "TICKETING", enabled: true }, { moduleType: "CHECK_IN", enabled: true }] },
    },
  });
  eventId = event.id;
  eventIds.push(event.id);
  const general = await prisma.eventTicketType.create({ data: { eventId, name: "General", price: 0, currency: "INR", capacity: 50, status: "ACTIVE" } });
  const vip = await prisma.eventTicketType.create({ data: { eventId, name: "VIP", price: 0, currency: "INR", capacity: 50, status: "ACTIVE" } });
  vipTypeId = vip.id;
  const question = await prisma.eventCheckoutQuestion.create({ data: { eventId, label: "Company name", type: "TEXT", required: false, position: 0 } });
  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });
  const buyer = await prisma.user.create({ data: { email: `badge-buyer-${ts}@example.com`, passwordHash: "x", fullName: "Badge Buyer" } });
  userIds.push(buyer.id);
  const issue = async (key: string, name: string, typeId: string, status: "ACTIVE" | "USED" | "REFUNDED", company?: string) => {
    const payment = await prisma.payment.create({ data: { amount: 0, baseAmount: 0, organizerAmount: 0, currency: "INR", provider: "test", status: "paid", pricingVersionId: pricingVersion.id } });
    const order = await prisma.eventTicketOrder.create({ data: { eventId, userId: buyer.id, paymentId: payment.id, quantity: 1, unitPrice: 0, subtotal: 0, totalAmount: 0, currency: "INR", status: "PAID" } });
    if (company) await prisma.eventCheckoutAnswer.create({ data: { orderId: order.id, questionId: question.id, questionLabel: question.label, answer: company } });
    const ticket = await prisma.eventTicket.create({ data: { eventId, eventTicketOrderId: order.id, eventTicketTypeId: typeId, userId: buyer.id, attendeeName: name, attendeeEmail: `${key}-${ts}@example.com`, ticketCode: `BDG${key.toUpperCase()}${ts}`.slice(0, 20), qrTokenHash: `${key}-qr-${ts}`, status } });
    tickets[key] = ticket.id;
  };
  await issue("asha", "Asha Rao", general.id, "USED", "Rao Textiles");
  await issue("vikram", "Vikram Shah", vip.id, "ACTIVE");
  await issue("devi", "देवी पटेल", general.id, "ACTIVE");
  await issue("refunded", "Refunded Person", general.id, "REFUNDED");
});

after(async () => {
  try {
    const orders = await prisma.eventTicketOrder.findMany({ where: { eventId: { in: eventIds } }, select: { id: true, paymentId: true } });
    await prisma.eventTicket.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventCheckoutAnswer.deleteMany({ where: { orderId: { in: orders.map((o) => o.id) } } });
    await prisma.eventTicketOrder.deleteMany({ where: { id: { in: orders.map((o) => o.id) } } });
    await prisma.payment.deleteMany({ where: { id: { in: orders.map((o) => o.paymentId) } } });
    await prisma.eventCheckoutQuestion.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventModuleEnablement.deleteMany({ where: { eventId: { in: eventIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("badgePrinting cleanup failed", error);
  } finally {
    await stop();
  }
});

function badges(query: string, token = organizerToken) {
  return fetch(`${baseUrl}/api/event-ticket-check-ins/badges.pdf?${query}`, { headers: { Authorization: `Bearer ${token}` } });
}

/** Rough page count of a pdfkit document. */
async function pageCount(res: Response): Promise<number> {
  const text = Buffer.from(await res.arrayBuffer()).toString("latin1");
  return (text.match(/\/Type \/Page\b/g) ?? []).length;
}

test("company questions are recognised by their label", () => {
  for (const label of ["Company", "Company name", "Your organisation", "Organization", "Employer"]) assert.equal(isCompanyQuestion(label), true, label);
  for (const label of ["T-shirt size", "Dietary needs", "Accompanying person"]) assert.equal(isCompanyQuestion(label), false, label);
});

test("the renderer makes one 4x3 page per badge, or six badges per A4 sheet, and copes with long and Hindi names", async () => {
  const many = Array.from({ length: 7 }, (_, i) => ({
    attendeeName: i === 0 ? "Venkatanarasimharajuvaripeta Subrahmanyam Krishnamurthy" : i === 1 ? "देवी पटेल" : `Guest ${i}`,
    company: i % 2 ? "ExhibitTix" : null, ticketTypeName: "General", eventTitle: "Badge Summit", ticketCode: `T${i}`, qrPayload: `ETX1.T${i}.sig`,
  }));
  const label = await renderBadgesPdf(many.slice(0, 2), "label");
  assert.equal(label.subarray(0, 5).toString(), "%PDF-");
  assert.equal((label.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length, 2);
  const sheet = await renderBadgesPdf(many, "sheet");
  assert.equal((sheet.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length, 2, "7 badges fill one A4 sheet and start a second");
});

test("one ticket's badge prints on a 4x3 page; a refunded or unknown ticket has none", async () => {
  const one = await badges(`eventId=${eventId}&ticketId=${tickets.asha}`);
  assert.equal(one.status, 200, await one.clone().text());
  assert.equal(one.headers.get("content-type"), "application/pdf");
  assert.equal(one.headers.get("x-badge-count"), "1");
  assert.match(one.headers.get("content-disposition") ?? "", /inline; filename="badge-BDGASHA/);
  assert.equal(await pageCount(one), 1);

  assert.equal((await badges(`eventId=${eventId}&ticketId=${tickets.refunded}`)).status, 404);
  assert.equal((await badges(`eventId=${eventId}&ticketId=${crypto.randomUUID()}`)).status, 404);
});

test("a batch covers live tickets only, and filters by arrival and ticket type", async () => {
  const all = await badges(`eventId=${eventId}`);
  assert.equal(all.status, 200);
  assert.equal(all.headers.get("x-badge-count"), "3", "the refunded ticket is left out");
  assert.equal(all.headers.get("x-badge-pages"), "1");

  const notHere = await badges(`eventId=${eventId}&checkedIn=no`);
  assert.equal(notHere.headers.get("x-badge-count"), "2");
  const here = await badges(`eventId=${eventId}&checkedIn=yes`);
  assert.equal(here.headers.get("x-badge-count"), "1");
  const vip = await badges(`eventId=${eventId}&ticketTypeId=${vipTypeId}`);
  assert.equal(vip.headers.get("x-badge-count"), "1");
  const labels = await badges(`eventId=${eventId}&layout=label`);
  assert.equal(await pageCount(labels), 3, "label layout: one page per badge");

  assert.equal((await badges(`eventId=${eventId}&ticketTypeId=${vipTypeId}&checkedIn=yes`)).status, 404, "nothing matches");
  assert.equal((await badges(`eventId=${eventId}&layout=poster`)).status, 400);
});

test("another organizer, a visitor, or an event without Check-in gets no badges", async () => {
  const other = await bootstrapOrganizer(baseUrl, "badges-other", ts);
  organizerIds.push(other.organizerId);
  userIds.push(other.userId);
  assert.equal((await badges(`eventId=${eventId}`, other.token)).status, 403);
  assert.equal((await fetch(`${baseUrl}/api/event-ticket-check-ins/badges.pdf?eventId=${eventId}`)).status, 401);

  await prisma.eventModuleEnablement.updateMany({ where: { eventId, moduleType: "CHECK_IN" }, data: { enabled: false } });
  try {
    assert.equal((await badges(`eventId=${eventId}`)).status, 409);
  } finally {
    await prisma.eventModuleEnablement.updateMany({ where: { eventId, moduleType: "CHECK_IN" }, data: { enabled: true } });
  }
});
