import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { applyAsExhibitor, approveParticipation, bootstrapOrganizer, cleanupOrganizers, createStall } from "./helpers/entitlementFixtures";
import { cleanupOrphanPayments, mockComplete, selectStall } from "./helpers/phase21bFixtures";
import { addDays, lastDayToPay, planDatesProblem, planToday, splitStallTotal, stallPlanInput } from "../src/lib/stallPaymentPlans";
import { runStallPlanTick } from "../src/lib/stallPlanRelease";
import { applyPaymentOutcome } from "../src/lib/paymentService";
import { finalizeRefundSuccess } from "../src/lib/refundService";
import { processEventCancellation } from "../src/lib/eventCancellation";

/** Paying for a stall in parts: every rupee, every date, and what happens when something goes wrong. */

let baseUrl: string;
let stop: () => Promise<void>;
let switchBefore: boolean | null = null;
const organizerIds: string[] = [];
const ts = Date.now();
const DAY = 86_400_000;
const today = planToday(new Date());
const FIRST = addDays(today, 10);
const SECOND = addDays(today, 30);
const STARTS = addDays(today, 60);

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  switchBefore = (await prisma.platformSettings.findUnique({ where: { id: "singleton" } }))?.stallPaymentPlansEnabled ?? null;
  await prisma.platformSettings.upsert({ where: { id: "singleton" }, create: { id: "singleton", stallPaymentPlansEnabled: true }, update: { stallPaymentPlansEnabled: true } });
});

after(async () => {
  if (switchBefore === null) await prisma.platformSettings.delete({ where: { id: "singleton" } });
  else await prisma.platformSettings.update({ where: { id: "singleton" }, data: { stallPaymentPlansEnabled: switchBefore } });
  await prisma.refundRequest.deleteMany({ where: { organizerId: { in: organizerIds } } });
  await prisma.eventCancellation.deleteMany({ where: { organizerId: { in: organizerIds } } });
  await cleanupOrphanPayments();
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

async function call(token: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${baseUrl}/api${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const PLAN = { enabled: true, depositPercent: 30, instalments: [{ percent: 30, dueOn: FIRST }, { percent: 40, dueOn: SECOND }], missedRule: "KEEP", graceDays: 3 };
type Exhibitor = Awaited<ReturnType<typeof applyAsExhibitor>>;
type Rule = "KEEP" | "RELEASE_KEEP_DEPOSIT" | "RELEASE_REFUND_ALL";

async function setUp(label: string, { rule = "KEEP" as Rule, price = 10_001, exhibitors = 1 } = {}) {
  const organizer = await bootstrapOrganizer(baseUrl, `plan-${label}`, ts);
  organizerIds.push(organizer.organizerId);
  const exhibitionId = organizer.firstExhibitionId;
  const dates = { startDate: new Date(`${STARTS}T06:00:00Z`), endDate: new Date(`${addDays(STARTS, 2)}T06:00:00Z`) };
  const { eventId } = await prisma.exhibition.update({ where: { id: exhibitionId }, data: dates });
  if (eventId) await prisma.event.update({ where: { id: eventId }, data: dates });
  const stall = await createStall(baseUrl, organizer.token, exhibitionId, price);
  const people: Exhibitor[] = [];
  for (let i = 0; i < exhibitors; i += 1) {
    const person = await applyAsExhibitor(baseUrl, exhibitionId, `plan-${label}-${i}`, ts);
    assert.equal((await approveParticipation(baseUrl, organizer.token, exhibitionId, person.participationId)).status, 200);
    people.push(person);
  }
  const saved = await call(organizer.token, "PUT", `/exhibitions/${exhibitionId}/payment-plan`, { ...PLAN, missedRule: rule });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  return { organizer, exhibitionId, eventId, stallId: stall.body.stall.id as string, people };
}

const pay = (person: Exhibitor, body: unknown = {}) => call(person.token, "POST", `/exhibitor/participations/${person.participationId}/payment`, body);
const payPart = (person: Exhibitor, instalmentId: string) => call(person.token, "POST", `/exhibitor/participations/${person.participationId}/instalments/${instalmentId}/payment`);
const complete = async (person: Exhibitor, paymentId: string) => {
  const done = await mockComplete(baseUrl, person.token, paymentId, "success");
  assert.equal(done.status, 200, JSON.stringify(done.body));
};
const schedule = (participationId: string) => prisma.stallPaymentSchedule.findFirstOrThrow({ where: { participationId }, orderBy: { createdAt: "desc" }, include: { instalments: { orderBy: { number: "asc" } } } });
const stallRow = (id: string) => prisma.stall.findUniqueOrThrow({ where: { id } });
const paymentRow = (id: string) => prisma.payment.findUniqueOrThrow({ where: { id }, include: { refunds: true } });
const statusOf = async (participationId: string) => (await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: participationId } })).status;
const nothingHeld = async () => [];
const at = (day: string, hour = 6) => new Date(`${day}T${String(hour).padStart(2, "0")}:00:00Z`);
const tick = (exhibitionId: string, day: string, lookUp: () => Promise<Array<{ status: string }>> = nothingHeld) => runStallPlanTick(at(day), { force: true, exhibitionId, lookUp });
const notices = async (type: string, entityId: string) => (await prisma.notificationIntent.findMany({ where: { event_type: type, entity_id: entityId }, orderBy: { created_at: "asc" } })).map((row) => (row.payload as { title: string; message: string }));

/** The stand-in gateway says "on its way" to every refund. This is it saying "done". */
async function refundsArrive(participationId: string) {
  const refunds = await prisma.refund.findMany({ where: { status: "PROCESSING", payment: { stallBooking: { exhibitionExhibitorId: participationId } } }, orderBy: { createdAt: "asc" } });
  for (const refund of refunds) await finalizeRefundSuccess(refund.id, `rfnd_${refund.id}`);
}

/** Reserves the stall and pays the deposit. */
async function deposit(person: Exhibitor, stallId: string) {
  assert.equal((await selectStall(baseUrl, person.token, person.participationId, stallId)).status, 200);
  const opened = await pay(person, { plan: true });
  assert.equal(opened.status, 201, JSON.stringify(opened.body));
  await complete(person, opened.body.payment.id);
  return { paymentId: opened.body.payment.id as string, plan: await schedule(person.participationId) };
}

test("the parts always add up to the total, whatever the price and the shares", () => {
  const plans = [
    { depositPercent: 30, instalments: [{ percent: 30, dueOn: FIRST }, { percent: 40, dueOn: SECOND }] },
    { depositPercent: 33, instalments: [{ percent: 33, dueOn: FIRST }, { percent: 34, dueOn: SECOND }] },
    { depositPercent: 5, instalments: [17, 19, 23, 29, 7].map((percent, i) => ({ percent, dueOn: addDays(FIRST, i) })) },
  ];
  for (const plan of plans) {
    for (const total of [100, 101, 999, 1000.01, 1234.56, 9999.99, 10_001, 33_333.33, 99_999_999.99]) {
      const parts = splitStallTotal(total, plan, today)!;
      assert.equal(parts.reduce((sum, part) => sum + Math.round(part.amount * 100), 0), Math.round(total * 100), `${total}`);
      assert.ok(parts.every((part) => part.amount >= 1));
      assert.ok(parts.slice(0, -1).every((part) => Number.isInteger(part.amount)), "whole rupees except the last");
    }
    // A date that has come is paid with the deposit.
    const late = splitStallTotal(10_000, plan, FIRST)!;
    assert.equal(late.length, plan.instalments.length);
    assert.equal(late[0].amount, 100 * (plan.depositPercent + plan.instalments[0].percent));
    assert.equal(splitStallTotal(10_000, plan, addDays(SECOND, 5)), null, "nothing left to pay later");
  }
  assert.equal(splitStallTotal(2, plans[0], today), null, "too little to cut up");
});

test("a plan that can't work is refused", () => {
  const problem = (change: object) => { const r = stallPlanInput.safeParse({ ...PLAN, ...change }); return r.success ? null : r.error.issues[0].message; };
  assert.equal(problem({}), null);
  assert.match(problem({ depositPercent: 40 })!, /add up to 110%/);
  assert.match(problem({ instalments: [{ percent: 30, dueOn: SECOND }, { percent: 40, dueOn: FIRST }] })!, /after the one before/);
  assert.match(problem({ instalments: [{ percent: 70, dueOn: "2026-02-30" }] })!, /real date/);
  assert.equal(planDatesProblem({ ...PLAN, missedRule: "KEEP" }, SECOND), null);
  assert.match(planDatesProblem({ ...PLAN, missedRule: "KEEP" }, addDays(SECOND, -1))!, /by the day the event starts/);
  assert.match(planDatesProblem({ ...PLAN, missedRule: "RELEASE_REFUND_ALL" }, addDays(SECOND, 3))!, /freed stall/);
  assert.equal(lastDayToPay("2027-01-10", 3, "2027-01-11"), "2027-01-13");
  assert.equal(lastDayToPay("2027-01-10", 3, "2027-01-20"), "2027-01-21", "told late: still a full day");
});

test("deposit, two later payments, then the pass: to the rupee", async () => {
  const { organizer, exhibitionId, stallId, people: [a, other] } = await setUp("happy", { exhibitors: 2 });
  assert.equal((await selectStall(baseUrl, a.token, a.participationId, stallId)).status, 200);

  const offer = await call(a.token, "GET", `/exhibitor/participations/${a.participationId}/payment-plan`);
  assert.deepEqual(offer.body.plan.parts.map((p: { amount: number }) => p.amount), [3000, 3000, 4001]);
  assert.equal((await call(other.token, "GET", `/exhibitor/participations/${a.participationId}/payment-plan`)).status, 404);
  assert.equal((await pay(a, { plan: true, promoCode: "SAVE" })).status, 400, "no code with a plan");

  const opened = await pay(a, { plan: true });
  assert.equal(opened.status, 201, JSON.stringify(opened.body));
  assert.equal(Number((await paymentRow(opened.body.payment.id)).baseAmount), 3000);
  assert.equal((await schedule(a.participationId)).status, "PENDING");
  await complete(a, opened.body.payment.id);
  assert.equal((await stallRow(stallId)).status, "sold");
  assert.equal(await statusOf(a.participationId), "confirmed");

  let plan = await schedule(a.participationId);
  assert.equal(plan.status, "ACTIVE");
  const [first, second] = [plan.instalments[1].id, plan.instalments[2].id];
  const pass = await call(a.token, "GET", `/exhibitor/participations/${a.participationId}/pass`);
  assert.equal(pass.status, 409);
  assert.equal(pass.body.code, "PLAN_NOT_COMPLETE");

  assert.equal((await payPart(a, second)).status, 409, "the earlier part first");
  assert.equal((await payPart(other, first)).status, 404, "somebody else's plan");

  // Two clicks at once open one checkout.
  const clicks = await Promise.all([payPart(a, first), payPart(a, first), payPart(a, first)]);
  const good = clicks.filter((click) => click.status < 300);
  assert.ok(good.length >= 1, JSON.stringify(clicks.map((c) => c.body)));
  assert.equal(new Set(good.map((click) => click.body.payment.id)).size, 1);
  assert.equal(await prisma.stallBooking.count({ where: { instalmentId: first } }), 1);
  const again = await payPart(a, first);
  assert.equal(again.body.payment.id, good[0].body.payment.id, "the open checkout is handed back");
  assert.equal(again.body.order.providerOrderId, good[0].body.order.providerOrderId);

  // A payment that fails leaves the stall alone, and another try works.
  await mockComplete(baseUrl, a.token, again.body.payment.id, "failure");
  assert.equal((await stallRow(stallId)).status, "sold");
  assert.equal(await statusOf(a.participationId), "confirmed");
  const retry = await payPart(a, first);
  assert.equal(retry.status, 201, JSON.stringify(retry.body));
  await complete(a, retry.body.payment.id);
  assert.equal((await payPart(a, first)).status, 409, "already paid");

  // The stall's own payment call still answers "paid" and opens nothing new.
  const base = await pay(a);
  assert.equal(base.status, 200);
  assert.equal(base.body.alreadyPaid, true);
  assert.equal(base.body.payment.id, opened.body.payment.id);

  const last = await payPart(a, second);
  await complete(a, last.body.payment.id);
  plan = await schedule(a.participationId);
  assert.equal(plan.status, "COMPLETED");
  const paid = await prisma.payment.findMany({ where: { status: "paid", stallBooking: { exhibitionExhibitorId: a.participationId } } });
  assert.equal(paid.length, 3);
  assert.equal(paid.reduce((sum, p) => sum + Number(p.baseAmount), 0), 10_001);

  const ready = await call(a.token, "GET", `/exhibitor/participations/${a.participationId}/pass`);
  assert.equal(ready.status, 200);
  assert.equal((await call(organizer.token, "GET", `/bookings/stalls/pass/${encodeURIComponent(ready.body.token)}`)).body.valid, true);

  const invoice = (await call(a.token, "GET", `/exhibitor/participations/${a.participationId}/invoice?paymentId=${retry.body.payment.id}`)).body.invoice;
  assert.equal(invoice.subtotal, 3000);
  assert.equal(invoice.lines.length, 1);
  assert.match(invoice.lines[0].description, /payment 2 of 3/);
  assert.deepEqual(invoice.plan, { part: 1, parts: 3, stallTotal: 10_001, paid: 10_001, left: 0 });

  const receipts = await notices("STALL_INSTALMENT_PAID", a.participationId);
  assert.equal(receipts.length, 2);
  assert.match(receipts[0].message, /₹3,000.*₹4,001 is left/);
  assert.equal(receipts[1].title, "Your stall is fully paid");
  const [confirmed] = await notices("STALL_BOOKING_CONFIRMED", a.participationId);
  assert.match(confirmed.message, /This was the deposit\. Your next payment is ₹3,000/);

  const seen = await call(organizer.token, "GET", `/exhibitions/${exhibitionId}/payment-plan`);
  assert.equal(seen.body.schedules[0].paid, 10_001);
  assert.equal(seen.body.schedules[0].due, 0);
});

test("the pass of a plan that is not fully paid is turned away at the gate", async () => {
  const { organizer, stallId, people: [a] } = await setUp("gate");
  await deposit(a, stallId);
  const { createExhibitorPassToken } = await import("../src/lib/exhibitorPass");
  const booking = await prisma.stallBooking.findFirstOrThrow({ where: { exhibitionExhibitorId: a.participationId } });
  const scan = await call(organizer.token, "GET", `/bookings/stalls/pass/${encodeURIComponent(createExhibitorPassToken(booking.id))}`);
  assert.equal(scan.status, 200);
  assert.equal(scan.body.valid, false);
});

test("the same money arriving twice counts once, and a second payment for a part goes back", async () => {
  const { stallId, people: [a] } = await setUp("twice");
  const { plan } = await deposit(a, stallId);
  const part = plan.instalments[1].id;
  const one = await payPart(a, part);
  // The first checkout is left for long enough that a second one is opened, and then both are paid.
  await prisma.payment.update({ where: { id: one.body.payment.id }, data: { createdAt: new Date(Date.now() - DAY), providerOrderId: null } });
  const two = await payPart(a, part);
  assert.equal(two.status, 201, JSON.stringify(two.body));
  assert.notEqual(two.body.payment.id, one.body.payment.id);
  const settled = await Promise.all([1, 2, 3].map(() => applyPaymentOutcome(two.body.payment.id, "paid", { providerPaymentId: `pay_two_${ts}` })));
  assert.equal(settled.filter((r) => r.applied).length, 1);
  const late = await applyPaymentOutcome(one.body.payment.id, "paid", { providerPaymentId: `pay_one_${ts}` });
  assert.equal("requiresRefund" in late && late.requiresRefund, true);
  const after = await schedule(a.participationId);
  assert.equal(after.instalments[1].paidPaymentId, two.body.payment.id);
  assert.equal(after.instalments[2].status, "DUE");
});

test("reminders go out once each, and with 'only remind' the stall is never taken away", async () => {
  const { organizer, exhibitionId, stallId, people: [a] } = await setUp("keep");
  await deposit(a, stallId);
  const titles = async () => (await notices("STALL_INSTALMENT_REMINDER", a.participationId)).map((n) => n.title);
  await tick(exhibitionId, addDays(FIRST, -4));
  assert.deepEqual(await titles(), []);
  await tick(exhibitionId, addDays(FIRST, -3));
  await tick(exhibitionId, addDays(FIRST, -2));
  assert.deepEqual(await titles(), ["Your stall payment is due soon"]);
  await tick(exhibitionId, FIRST);
  await tick(exhibitionId, FIRST);
  for (let day = 1; day < 9; day += 1) await tick(exhibitionId, addDays(FIRST, day));
  assert.deepEqual(await titles(), ["Your stall payment is due soon", "Your stall payment is due today", "You missed a stall payment"]);
  assert.equal((await stallRow(stallId)).status, "sold");
  const plan = await schedule(a.participationId);
  assert.equal((await notices("ORGANIZER_STALL_PLAN_MISSED", plan.id)).length, 1);

  // The organizer can give them another date; a stranger can not.
  const path = `/exhibitions/${exhibitionId}/payment-plans/${plan.id}/instalments/${plan.instalments[1].id}`;
  const stranger = await bootstrapOrganizer(baseUrl, "plan-stranger", ts);
  organizerIds.push(stranger.organizerId);
  assert.equal((await call(stranger.token, "PATCH", path, { dueOn: addDays(FIRST, 12) })).status, 404);
  assert.equal((await call(stranger.token, "GET", `/exhibitions/${exhibitionId}/payment-plan`)).status, 404);
  assert.equal((await call(stranger.token, "PATCH", `/exhibitions/${stranger.firstExhibitionId}/payment-plans/${plan.id}/instalments/${plan.instalments[1].id}`, { dueOn: addDays(FIRST, 12) })).status, 404);
  assert.equal((await call(organizer.token, "PATCH", path, { dueOn: SECOND })).status, 400, "not on the next payment's date");
  assert.equal((await call(organizer.token, "PATCH", path, { dueOn: addDays(FIRST, 12) })).status, 200);
  await tick(exhibitionId, addDays(FIRST, 12));
  assert.equal((await titles()).at(-1), "Your stall payment is due today");
});

test("a missed payment frees the stall after the extra days: the deposit stays, the rest goes back", async () => {
  const { organizer, exhibitionId, stallId, people: [a] } = await setUp("release", { rule: "RELEASE_KEEP_DEPOSIT" });
  const { paymentId: depositId, plan } = await deposit(a, stallId);
  const first = await payPart(a, plan.instalments[1].id);
  await complete(a, first.body.payment.id);

  // Nobody was told yet, however late it is: the first thing that happens is the message.
  assert.deepEqual(await tick(exhibitionId, addDays(SECOND, 1)), { reminded: 1, released: 0 });
  await tick(exhibitionId, addDays(SECOND, 3));
  assert.equal((await stallRow(stallId)).status, "sold", "the last day is still theirs");
  const reminders = await notices("STALL_INSTALMENT_REMINDER", a.participationId);
  assert.equal(reminders.at(-1)!.title, "Last day to pay for your stall");

  // Money that may be on its way keeps the stall.
  const open = await payPart(a, plan.instalments[2].id);
  assert.equal((await tick(exhibitionId, addDays(SECOND, 4), async () => [{ status: "authorized" }])).released, 0);
  assert.equal((await stallRow(stallId)).status, "sold");

  assert.equal((await tick(exhibitionId, addDays(SECOND, 4))).released, 1);
  assert.equal((await tick(exhibitionId, addDays(SECOND, 5))).released, 0);
  await refundsArrive(a.participationId);
  const freed = await stallRow(stallId);
  assert.equal(freed.status, "available");
  assert.equal(freed.exhibitionExhibitorId, null);
  assert.equal(await statusOf(a.participationId), "cancelled");
  const after = await schedule(a.participationId);
  assert.equal(after.status, "RELEASED");
  assert.ok(after.refundsSentAt);
  assert.deepEqual(after.instalments.map((i) => i.status), ["PAID", "REFUNDED", "CANCELLED"]);
  assert.equal((await paymentRow(depositId)).status, "paid", "the deposit is kept");
  const returned = await paymentRow(first.body.payment.id);
  assert.equal(returned.status, "refunded");
  assert.equal(returned.refunds.length, 1);
  const [told] = await notices("STALL_PLAN_RELEASED", a.participationId);
  assert.match(told.message, /₹3,000 is on its way back.*deposit of ₹3,000 is not returned/);

  // The checkout that was still open is paid after all: that money goes back and the stall stays free.
  const late = await mockComplete(baseUrl, a.token, open.body.payment.id, "success");
  assert.equal(late.status, 200);
  await refundsArrive(a.participationId);
  assert.equal((await paymentRow(open.body.payment.id)).status, "refunded");
  assert.equal((await stallRow(stallId)).status, "available");
  assert.equal((await payPart(a, plan.instalments[2].id)).status, 409);

  // They can come back and pay in full. The deposit kept earlier is not taken for this booking's payment.
  const mine = await call(a.token, "GET", "/exhibitor/participations");
  assert.equal(mine.body.participations[0].paymentPlan.status, "RELEASED");
  assert.equal((await call(a.token, "POST", "/exhibitor/participations", { exhibitionId })).status < 300, true);
  assert.equal((await approveParticipation(baseUrl, organizer.token, exhibitionId, a.participationId)).status, 200);
  assert.equal((await selectStall(baseUrl, a.token, a.participationId, stallId)).status, 200);
  const full = await pay(a);
  assert.equal(full.status, 201, JSON.stringify(full.body));
  assert.equal(Number((await paymentRow(full.body.payment.id)).baseAmount), 10_001);
  await complete(a, full.body.payment.id);
  assert.equal((await stallRow(stallId)).status, "sold");
  const { paymentPlan } = (await call(a.token, "GET", "/exhibitor/participations")).body.participations[0];
  assert.equal(paymentPlan, null, "the old plan is not shown on a booking paid in full");

  // Returning that booking frees the stall, although the old deposit was kept.
  const refund = await call(organizer.token, "POST", `/organizer/payments/${full.body.payment.id}/refund`, { reason: "CUSTOMER_REQUEST", idempotencyKey: `r-${ts}` });
  assert.ok(refund.status < 300, JSON.stringify(refund.body));
  await refundsArrive(a.participationId);
  assert.equal((await stallRow(stallId)).status, "available");
});

test("with 'return everything' the deposit goes back too", async () => {
  const { exhibitionId, stallId, people: [a] } = await setUp("release-all", { rule: "RELEASE_REFUND_ALL" });
  const { paymentId } = await deposit(a, stallId);
  // The server was off for a week: they still get the message first and the whole next day.
  const back = addDays(FIRST, 7);
  assert.deepEqual(await tick(exhibitionId, back), { reminded: 1, released: 0 });
  assert.equal((await tick(exhibitionId, addDays(back, 1))).released, 0);
  assert.equal((await tick(exhibitionId, addDays(back, 2))).released, 1);
  await refundsArrive(a.participationId);
  assert.equal((await paymentRow(paymentId)).status, "refunded");
  assert.equal((await stallRow(stallId)).status, "available");
});

test("paying and freeing at the same moment: the stall is kept or the money goes back, never both or neither", async () => {
  for (let round = 0; round < 4; round += 1) {
    const { exhibitionId, stallId, people: [a] } = await setUp(`race-${round}`, { rule: "RELEASE_KEEP_DEPOSIT" });
    const { plan } = await deposit(a, stallId);
    const open = await payPart(a, plan.instalments[1].id);
    await tick(exhibitionId, addDays(FIRST, 1));
    await Promise.all([tick(exhibitionId, addDays(FIRST, 4)), mockComplete(baseUrl, a.token, open.body.payment.id, "success")]);
    await refundsArrive(a.participationId);
    const [stall, payment, now] = [await stallRow(stallId), await paymentRow(open.body.payment.id), await schedule(a.participationId)];
    if (now.status === "ACTIVE") {
      assert.equal(stall.status, "sold");
      assert.equal(payment.status, "paid");
      assert.equal(now.instalments[1].status, "PAID");
    } else {
      assert.equal(now.status, "RELEASED");
      assert.equal(stall.status, "available");
      assert.equal(payment.status, "refunded");
    }
  }
});

test("an approved refund returns every part and frees the stall; nothing is due while it is decided", async () => {
  const { organizer, exhibitionId, stallId, people: [a] } = await setUp("refund", { rule: "RELEASE_KEEP_DEPOSIT" });
  const { paymentId: depositId, plan } = await deposit(a, stallId);
  const first = await payPart(a, plan.instalments[1].id);
  await complete(a, first.body.payment.id);
  const asked = await call(a.token, "POST", "/refund-requests", { participationId: a.participationId, reason: "We can't come any more" });
  assert.equal(asked.status, 201, JSON.stringify(asked.body));
  assert.equal((await payPart(a, plan.instalments[2].id)).status, 409);
  await tick(exhibitionId, addDays(SECOND, 1));
  assert.equal((await tick(exhibitionId, addDays(SECOND, 6))).released, 0);

  const list = await call(organizer.token, "GET", "/organizer/payments/refund-requests?status=pending");
  const fees = Number((await paymentRow(depositId)).amount) + Number((await paymentRow(first.body.payment.id)).amount);
  assert.equal(Number(list.body.requests[0].amount), fees, "the organizer sees the whole sum");
  const decided = await call(organizer.token, "POST", `/organizer/payments/refund-requests/${asked.body.request.id}/decision`, { decision: "APPROVE" });
  assert.equal(decided.status, 200, JSON.stringify(decided.body));
  // The stall is theirs until the last rupee is back, whichever part arrives first.
  assert.equal((await stallRow(stallId)).status, "sold");
  await refundsArrive(a.participationId);
  for (const id of [depositId, first.body.payment.id]) assert.equal((await paymentRow(id)).status, "refunded");
  assert.equal((await stallRow(stallId)).status, "available");
  assert.equal(await statusOf(a.participationId), "cancelled");
  const ended = await schedule(a.participationId);
  assert.equal(ended.status, "CANCELLED");
  assert.deepEqual(ended.instalments.map((i) => i.status), ["REFUNDED", "REFUNDED", "CANCELLED"]);
});

test("cancelling the event ends the plan and returns what was paid", async () => {
  const { organizer, eventId, stallId, people: [a] } = await setUp("cancelled");
  const { paymentId, plan } = await deposit(a, stallId);
  const open = await payPart(a, plan.instalments[1].id);
  const cancelled = await call(organizer.token, "POST", `/events/${eventId}/cancel`, { reason: "The hall is closed" });
  assert.ok(cancelled.status < 300, JSON.stringify(cancelled.body));
  const job = await prisma.eventCancellation.findUniqueOrThrow({ where: { eventId: eventId! } });
  // The cancel request starts the same job itself, so wait for whichever of the two has it.
  await processEventCancellation(job.id);
  for (let i = 0; i < 50 && (await paymentRow(paymentId)).refunds.length === 0; i += 1) await new Promise((r) => setTimeout(r, 100));
  await refundsArrive(a.participationId);
  assert.equal((await paymentRow(paymentId)).status, "refunded");
  assert.equal((await schedule(a.participationId)).status, "CANCELLED");
  assert.equal((await payPart(a, plan.instalments[1].id)).status, 409);
  await mockComplete(baseUrl, a.token, open.body.payment.id, "success");
  await refundsArrive(a.participationId);
  assert.equal((await paymentRow(open.body.payment.id)).status, "refunded", "money that arrives afterwards goes back");
});

test("off means off: nobody is offered a plan, and agreements already made carry on", async () => {
  const { organizer, exhibitionId, stallId, people: [a] } = await setUp("switch");
  const { plan } = await deposit(a, stallId);
  await prisma.platformSettings.update({ where: { id: "singleton" }, data: { stallPaymentPlansEnabled: false } });
  try {
    assert.equal((await call(organizer.token, "PUT", `/exhibitions/${exhibitionId}/payment-plan`, PLAN)).status, 409);
    const second = await createStall(baseUrl, organizer.token, exhibitionId, 5000);
    const b = await applyAsExhibitor(baseUrl, exhibitionId, "plan-switch-b", ts);
    await approveParticipation(baseUrl, organizer.token, exhibitionId, b.participationId);
    await selectStall(baseUrl, b.token, b.participationId, second.body.stall.id);
    assert.equal((await call(b.token, "GET", `/exhibitor/participations/${b.participationId}/payment-plan`)).body.plan, null);
    const refused = await pay(b, { plan: true });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, "PLAN_NOT_OFFERED");
    assert.equal((await pay(b)).status, 201, "the full price still works");
    const part = await payPart(a, plan.instalments[1].id);
    assert.equal(part.status, 201);
    await complete(a, part.body.payment.id);
    assert.equal((await schedule(a.participationId)).instalments[1].status, "PAID");
  } finally {
    await prisma.platformSettings.update({ where: { id: "singleton" }, data: { stallPaymentPlansEnabled: true } });
  }
});
