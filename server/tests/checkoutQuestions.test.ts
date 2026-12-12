import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

// Custom questions at checkout: organizer management, what a buyer sees, what checkout enforces and stores, the CSV export.

let baseUrl: string;
let stop: () => Promise<void>;

const ts = Date.now();
const password = "TestPassword123!";
const eventIds: string[] = [];
const userIds: string[] = [];
let eventId: string;
let freeTicketId: string;
let organizerToken: string;
let strangerToken: string;
let buyerToken: string;

async function signup(email: string, userType: "visitor" | "organizer") {
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, fullName: "Question " + userType, userType }),
  });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  userIds.push(body.user.id);
  return { id: body.user.id as string, token: body.token as string };
}

function api(token: string, path: string, method = "GET", body?: unknown) {
  return fetch(`${baseUrl}${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
}

const BASE = "/api/organizer/event-checkout-questions";

async function addQuestion(body: Record<string, unknown>) {
  const res = await api(organizerToken, BASE, "POST", { eventId, ...body });
  assert.equal(res.status, 201, await res.clone().text());
  return (await res.json()).question as { id: string; label: string; position: number; options: string[] | null };
}

function checkout(answers?: unknown, extra: Record<string, unknown> = {}) {
  return fetch(`${baseUrl}/api/event-ticket-orders/checkout`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${buyerToken}`, "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify({
      lines: [{ eventTicketTypeId: freeTicketId, quantity: 1 }],
      attendeeName: "Question Buyer",
      attendeeEmail: `question-buyer-${ts}@example.com`,
      ...(answers === undefined ? {} : { answers }),
      ...extra,
    }),
  });
}

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const organizer = await signup(`question-organizer-${ts}@example.com`, "organizer");
  organizerToken = organizer.token;
  strangerToken = (await signup(`question-stranger-${ts}@example.com`, "organizer")).token;
  buyerToken = (await signup(`question-buyer-${ts}@example.com`, "visitor")).token;
  const { organizerId } = await prisma.organizerMembership.findFirstOrThrow({ where: { userId: organizer.id, role: "owner" }, select: { organizerId: true } });
  const event = await prisma.event.create({
    data: {
      organizerId,
      ownerId: organizer.id,
      title: `Question Summit ${ts}`,
      eventType: "CONFERENCE",
      status: "PUBLISHED",
      visibility: "public",
      startDate: new Date(Date.now() + 7 * 86_400_000),
      endDate: new Date(Date.now() + 8 * 86_400_000),
      moduleEnablements: { create: { moduleType: "TICKETING", enabled: true } },
    },
  });
  eventId = event.id;
  eventIds.push(event.id);
  freeTicketId = (await prisma.eventTicketType.create({ data: { eventId, name: "Free pass", price: 0, capacity: 50, currency: "INR", maxPerOrder: 5, status: "ACTIVE" } })).id;
});

after(async () => {
  try {
    const orders = await prisma.eventTicketOrder.findMany({ where: { eventId: { in: eventIds } }, select: { id: true, paymentId: true } });
    await prisma.eventCheckoutAnswer.deleteMany({ where: { orderId: { in: orders.map((order) => order.id) } } });
    await prisma.eventTicket.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketReservation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketOrder.deleteMany({ where: { id: { in: orders.map((order) => order.id) } } });
    await prisma.paymentEvent.deleteMany({ where: { paymentId: { in: orders.map((order) => order.paymentId) } } });
    await prisma.payment.deleteMany({ where: { id: { in: orders.map((order) => order.paymentId) } } });
    await prisma.eventCheckoutQuestion.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventModuleEnablement.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

test("an organizer adds questions; bad input and other organizers are refused", async () => {
  const company = await addQuestion({ label: "  Company name ", type: "TEXT", required: true, helpText: "As on your badge" });
  assert.equal(company.label, "Company name");
  assert.equal(company.position, 0);
  const shirt = await addQuestion({ label: "T-shirt size", type: "CHOICE", options: ["S", "M", "L", "M", " "], required: false });
  assert.deepEqual(shirt.options, ["S", "M", "L"], "repeats and blanks are dropped");
  assert.equal(shirt.position, 1);
  await addQuestion({ label: "Anything we should know?", type: "LONG_TEXT" });

  const oneOption = await api(organizerToken, BASE, "POST", { eventId, label: "Size", type: "CHOICE", options: ["S"] });
  assert.equal(oneOption.status, 400);
  const noLabel = await api(organizerToken, BASE, "POST", { eventId, label: "  ", type: "TEXT" });
  assert.equal(noLabel.status, 400);

  const stranger = await api(strangerToken, BASE, "POST", { eventId, label: "Sneaky", type: "TEXT" });
  assert.equal(stranger.status, 404, "another organizer cannot add questions");
  assert.equal((await api(strangerToken, `${BASE}?eventId=${eventId}`)).status, 404);
  assert.equal((await api(strangerToken, `${BASE}/answers.csv?eventId=${eventId}`)).status, 404);
  assert.equal((await api(strangerToken, `${BASE}/${company.id}`, "PATCH", { label: "Hacked" })).status, 404);
  assert.equal((await api(strangerToken, `${BASE}/${company.id}`, "DELETE")).status, 404);
  assert.equal((await api(buyerToken, `${BASE}?eventId=${eventId}`)).status >= 400, true, "a visitor has no access");

  const listed = await (await api(organizerToken, `${BASE}?eventId=${eventId}`)).json();
  assert.deepEqual(listed.questions.map((q: { label: string }) => q.label), ["Company name", "T-shirt size", "Anything we should know?"]);
  assert.equal(listed.max, 10);
});

test("an event holds at most ten questions", async () => {
  const listed = await (await api(organizerToken, `${BASE}?eventId=${eventId}`)).json();
  for (let i = listed.questions.length; i < 10; i += 1) await addQuestion({ label: `Filler ${i}`, type: "TEXT" });
  const eleventh = await api(organizerToken, BASE, "POST", { eventId, label: "One too many", type: "TEXT" });
  assert.equal(eleventh.status, 409);
  // Make room again for the rest of the file.
  const after = await (await api(organizerToken, `${BASE}?eventId=${eventId}`)).json();
  for (const question of after.questions.filter((q: { label: string }) => q.label.startsWith("Filler"))) {
    assert.equal((await api(organizerToken, `${BASE}/${question.id}`, "DELETE")).status, 200);
  }
});

test("the public checkout response carries the live questions", async () => {
  const res = await fetch(`${baseUrl}/api/public/events/${eventId}/tickets`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.checkoutQuestions.map((q: { label: string; required: boolean }) => [q.label, q.required]), [["Company name", true], ["T-shirt size", false], ["Anything we should know?", false]]);
});

test("checkout enforces required and choice questions, and stores the answers with the order", async () => {
  const questions = (await (await api(organizerToken, `${BASE}?eventId=${eventId}`)).json()).questions as Array<{ id: string; label: string }>;
  const [company, shirt, notes] = questions;

  const missing = await checkout([]);
  assert.equal(missing.status, 400);
  assert.match((await missing.json()).error, /Company name/);
  const blank = await checkout([{ questionId: company.id, answer: "   " }]);
  assert.equal(blank.status, 400);
  const badChoice = await checkout([{ questionId: company.id, answer: "Acme" }, { questionId: shirt.id, answer: "XXL" }]);
  assert.equal(badChoice.status, 400);
  assert.match((await badChoice.json()).error, /T-shirt size/);
  const tooLong = await checkout([{ questionId: company.id, answer: "x".repeat(201) }]);
  assert.equal(tooLong.status, 400);
  assert.equal(await prisma.eventTicketOrder.count({ where: { eventId } }), 0, "a refused checkout leaves no order behind");

  const ok = await checkout([
    { questionId: company.id, answer: "  Acme Pvt Ltd " },
    { questionId: shirt.id, answer: "M" },
    { questionId: notes.id, answer: "" },
    { questionId: crypto.randomUUID(), answer: "an answer to a question that does not exist is ignored" },
  ]);
  assert.equal(ok.status, 201, await ok.clone().text());
  const order = (await ok.json()).order as { id: string };
  const stored = await prisma.eventCheckoutAnswer.findMany({ where: { orderId: order.id }, orderBy: { questionLabel: "asc" } });
  assert.deepEqual(stored.map((row) => [row.questionLabel, row.answer]), [["Company name", "Acme Pvt Ltd"], ["T-shirt size", "M"]]);
});

test("a question with answers is archived, not deleted, and its answers stay in the export", async () => {
  const listed = (await (await api(organizerToken, `${BASE}?eventId=${eventId}`)).json());
  assert.equal(listed.answeredOrders, 1);
  const shirt = listed.questions.find((q: { label: string }) => q.label === "T-shirt size");
  const removed = await api(organizerToken, `${BASE}/${shirt.id}`, "DELETE");
  assert.equal((await removed.json()).result, "archived");
  const notes = listed.questions.find((q: { label: string }) => q.label.startsWith("Anything"));
  assert.equal((await (await api(organizerToken, `${BASE}/${notes.id}`, "DELETE")).json()).result, "deleted", "an unanswered question is deleted outright");

  const after = (await (await api(organizerToken, `${BASE}?eventId=${eventId}`)).json());
  assert.deepEqual(after.questions.map((q: { label: string }) => q.label), ["Company name"]);
  const publicBody = await (await fetch(`${baseUrl}/api/public/events/${eventId}/tickets`)).json();
  assert.deepEqual(publicBody.checkoutQuestions.map((q: { label: string }) => q.label), ["Company name"], "buyers no longer see it");

  const csv = await api(organizerToken, `${BASE}/answers.csv?eventId=${eventId}`);
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get("content-type") ?? "", /text\/csv/);
  const text = (await csv.text()).replace(/^\uFEFF/, "");
  const [header, row] = text.trim().split("\r\n");
  assert.equal(header, '"Order","Name","Email","Phone","Tickets","Ordered on","Company name","T-shirt size"');
  assert.match(row, /"Question Buyer","question-buyer-\d+@example\.com","","1","\d{4}-\d{2}-\d{2}","Acme Pvt Ltd","M"$/);
});

test("answers are not required when the event asks nothing, and edit and reorder work", async () => {
  const company = (await (await api(organizerToken, `${BASE}?eventId=${eventId}`)).json()).questions[0];
  const edited = await api(organizerToken, `${BASE}/${company.id}`, "PATCH", { label: "Company or college", required: false });
  assert.equal((await edited.json()).question.label, "Company or college");
  const cannotChangeKind = await api(organizerToken, `${BASE}/${company.id}`, "PATCH", { type: "CHOICE" });
  assert.equal(cannotChangeKind.status, 400, "the kind of question is fixed once created");

  const second = await addQuestion({ label: "Dietary needs", type: "TEXT" });
  const reordered = await api(organizerToken, `${BASE}/order`, "PUT", { eventId, questionIds: [second.id, company.id] });
  assert.deepEqual((await reordered.json()).questions.map((q: { label: string }) => q.label), ["Dietary needs", "Company or college"]);
  const mismatch = await api(organizerToken, `${BASE}/order`, "PUT", { eventId, questionIds: [second.id] });
  assert.equal(mismatch.status, 409);

  // Nothing required any more: a plain checkout with no answers goes through.
  assert.equal((await api(organizerToken, `${BASE}/${second.id}`, "DELETE")).status, 200);
  const plain = await checkout();
  assert.equal(plain.status, 201, await plain.clone().text());
});
