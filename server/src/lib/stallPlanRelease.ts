import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { logAudit } from "./audit";
import { enqueueNotificationIntent } from "./notificationOutboxService";
import { enqueueParticipationNotification } from "./exhibitorLifecycleNotificationService";
import { applyPaymentOutcome } from "./paymentService";
import { RefundError, requestRefund } from "./refundService";
import { UNSETTLED_PAYMENT, askProvider, endStallClaims, gatewayHoldsNothing, offerFreedStalls, type OrderLookup } from "./stallRelease";
import { STALL_PLAN_PAGE, addDays, dayInWords, dayKey, endStallSchedules, lastDayToPay, money, planToday } from "./stallPaymentPlans";

/**
 * What happens on the dates of a stall payment plan: reminders, and the organizer's rule when a part is missed.
 *
 * A stall is freed only when the exhibitor was told that a payment was missed and had at least the whole next day to
 * pay, their extra days are over, the gateway holds no money for it, no refund is waiting, and the event has not started.
 */
const DAY_MS = 24 * 60 * 60_000;
export const PLAN_CHECK_EVERY_MS = 10 * 60_000;
const REMIND_DAYS_BEFORE = 3;
const BATCH = 200;
let lastRunAt = 0;

const OPEN_REFUND = { OR: [{ refundRequests: { some: { status: "PENDING" as const } } }, { refunds: { some: { status: { in: ["REQUESTED" as const, "PROCESSING" as const] } } } }] };
/** Somebody is already deciding about this money: no reminder, no payment and no release until that is done. */
export const planHasOpenRefund = async (tx: Prisma.TransactionClient | typeof prisma, scheduleId: string) =>
  (await tx.stallBooking.count({ where: { instalment: { is: { scheduleId } }, payment: { is: OPEN_REFUND } } })) > 0;

const dueSelect = {
  id: true, number: true, amount: true, dueOn: true, missedNoticeAt: true, scheduleId: true,
  schedule: {
    select: {
      id: true, participationId: true, stallId: true, missedRule: true, graceDays: true,
      stall: { select: { code: true, status: true, exhibitionExhibitorId: true } },
      participation: {
        select: {
          business: { select: { companyName: true } },
          exhibition: { select: { id: true, name: true, status: true, startDate: true, organizerId: true, event: { select: { status: true, startDate: true, timezone: true } } } },
        },
      },
    },
  },
} satisfies Prisma.StallInstalmentSelect;
type DuePart = Prisma.StallInstalmentGetPayload<{ select: typeof dueSelect }>;

function situation(part: DuePart, now: Date) {
  const { exhibition } = part.schedule.participation;
  const today = planToday(now, exhibition.event?.timezone);
  const starts = exhibition.event?.startDate ?? exhibition.startDate;
  const status = exhibition.event?.status ?? exhibition.status.toUpperCase();
  const started = (!!starts && planToday(starts, exhibition.event?.timezone) <= today) || status === "CANCELLED" || status === "COMPLETED";
  const dueOn = dayKey(part.dueOn);
  const lastDay = lastDayToPay(dueOn, part.schedule.graceDays, part.missedNoticeAt ? planToday(part.missedNoticeAt, exhibition.event?.timezone) : today);
  return { exhibition, today, dueOn, lastDay, started, missed: today > dueOn, frees: part.schedule.missedRule !== "KEEP" && !started };
}

export async function runStallPlanTick(now = new Date(), options: { force?: boolean; exhibitionId?: string; lookUp?: OrderLookup } = {}): Promise<{ reminded: number; released: number }> {
  if (!options.force && now.getTime() - lastRunAt < PLAN_CHECK_EVERY_MS) return { reminded: 0, released: 0 };
  lastRunAt = now.getTime();
  const inScope = options.exhibitionId ? { participation: { is: { exhibitionId: options.exhibitionId } } } : {};
  const result = { reminded: 0, released: 0 };
  let after: string | undefined;
  for (;;) {
    const due: DuePart[] = await prisma.stallInstalment.findMany({
      where: { status: "DUE", number: { gt: 0 }, dueOn: { lte: new Date(now.getTime() + (REMIND_DAYS_BEFORE + 1) * DAY_MS) }, schedule: { is: { status: "ACTIVE", ...inScope } } },
      orderBy: { id: "asc" }, take: BATCH, ...(after ? { cursor: { id: after }, skip: 1 } : {}), select: dueSelect,
    });
    for (const part of due) {
      try {
        if (await planHasOpenRefund(prisma, part.scheduleId)) continue;
        const { frees, today, lastDay } = situation(part, now);
        if (frees && part.missedNoticeAt !== null && today > lastDay) {
          if (await releaseMissedStall(part, now, options.lookUp ?? askProvider)) result.released += 1;
        } else if (await remind(part, now)) result.reminded += 1;
      } catch (error) {
        // One plan in trouble must not stop the others.
        console.error(JSON.stringify({ event: "stall_plan_check_failed", scheduleId: part.scheduleId, errorName: error instanceof Error ? error.name : "unknown" }));
      }
    }
    if (due.length < BATCH) break;
    after = due[due.length - 1].id;
  }
  const owed = await prisma.stallPaymentSchedule.findMany({ where: { status: "RELEASED", refundsSentAt: null, ...inScope }, select: { id: true }, take: BATCH });
  for (const { id } of owed) await sendReleaseRefunds(id);
  return result;
}

/** At most one message a part for each of: soon, today, missed, last day. */
async function remind(part: DuePart, now: Date): Promise<boolean> {
  const { exhibition, today, dueOn, lastDay, missed, frees, started } = situation(part, now);
  if (started && !missed) return false;
  const amount = money(part.amount);
  const stall = part.schedule.stall.code ? `stall ${part.schedule.stall.code}` : "your stall";
  const at = `${stall} at "${exhibition.name}"`;
  let kind: "soon" | "today" | "missed" | "last";
  let title: string;
  let message: string;
  if (missed) {
    const last = frees && part.missedNoticeAt !== null && today >= lastDay;
    kind = last ? "last" : "missed";
    title = last ? "Last day to pay for your stall" : "You missed a stall payment";
    message = `${amount} for ${at} was due on ${dayInWords(dueOn)}. ${frees ? last ? "Pay today to keep your stall." : `Pay by ${dayInWords(lastDay)} to keep your stall.` : "Please pay now."}`;
  } else if (today === dueOn) {
    kind = "today"; title = "Your stall payment is due today"; message = `Pay ${amount} for ${at} today.`;
  } else if (addDays(today, REMIND_DAYS_BEFORE) >= dueOn) {
    kind = "soon"; title = "Your stall payment is due soon"; message = `Pay ${amount} for ${at} by ${dayInWords(dueOn)}.`;
  } else return false;

  // The date is in the key: a date the organizer moves gets its own reminders.
  const key = `stall-instalment:${part.id}:${dueOn}:${kind}`;
  if (await prisma.notificationIntent.findFirst({ where: { idempotency_key: key }, select: { id: true } })) return false;
  await prisma.$transaction(async (tx) => {
    await enqueueParticipationNotification(tx, { type: "STALL_INSTALMENT_REMINDER", participationId: part.schedule.participationId, idempotencyKey: key, eventKey: key, actorUserId: null, title, message, actionUrl: STALL_PLAN_PAGE });
    if (kind !== "missed") return;
    await tx.stallInstalment.updateMany({ where: { id: part.id, status: "DUE" }, data: { missedNoticeAt: now } });
    const company = part.schedule.participation.business.companyName?.trim() || "An exhibitor";
    await enqueueNotificationIntent({
      eventKey: `organizer-${key}`, idempotencyKey: `organizer-${key}`, eventType: "ORGANIZER_STALL_PLAN_MISSED", entityType: "StallPaymentSchedule", entityId: part.scheduleId,
      payload: {
        organizerId: exhibition.organizerId,
        title: "A stall payment was missed",
        message: `${company} has not paid ${amount} for ${part.schedule.stall.code ? `stall ${part.schedule.stall.code}` : "a stall"} at ${exhibition.name}. It was due on ${dayInWords(dueOn)}.${frees ? ` The stall is freed after ${dayInWords(lastDay)} unless they pay.` : ""}`,
        actionUrl: `/organizer/exhibitions/${exhibition.id}?tab=stalls`,
      },
    }, tx);
  });
  return true;
}

async function releaseMissedStall(part: DuePart, now: Date, lookUp: OrderLookup): Promise<boolean> {
  const { schedule } = part;
  const { exhibition } = schedule.participation;
  // Close every checkout of this plan that is still open, but never one the gateway may hold money for.
  const open = await prisma.payment.findMany({
    where: { status: { in: [...UNSETTLED_PAYMENT] }, stallBooking: { is: { instalment: { is: { scheduleId: schedule.id } } } } },
    select: { id: true, status: true, providerOrderId: true, paymentAccountId: true },
  });
  for (const payment of open) if (!(await gatewayHoldsNothing(payment, lookUp))) return false;
  for (const payment of open) await applyPaymentOutcome(payment.id, "cancelled");

  const freed = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "stalls" WHERE "id" = ${schedule.stallId} FOR UPDATE`;
    await tx.$queryRaw`SELECT "id" FROM "stall_payment_schedules" WHERE "id" = ${schedule.id} FOR UPDATE`;
    // Paid, moved by the organizer, or a new checkout in the meantime.
    const still = await tx.stallInstalment.findFirst({ where: { id: part.id, status: "DUE", dueOn: part.dueOn, schedule: { is: { status: "ACTIVE" } } }, select: { id: true } });
    if (!still || (await planHasOpenRefund(tx, schedule.id))) return false;
    if ((await tx.payment.count({ where: { status: { in: [...UNSETTLED_PAYMENT] }, stallBooking: { is: { instalment: { is: { scheduleId: schedule.id } } } } } })) > 0) return false;
    const back = await tx.stall.updateMany({
      where: { id: schedule.stallId, status: "sold", exhibitionExhibitorId: schedule.participationId },
      data: { status: "available", exhibitionExhibitorId: null, reservedAt: null },
    });
    if (back.count === 0) {
      // The stall was taken from them some other way: nothing is due for it any more.
      await endStallSchedules(tx, { id: schedule.id });
      return false;
    }
    await tx.exhibitionExhibitor.updateMany({ where: { id: schedule.participationId, status: "confirmed" }, data: { status: "cancelled" } });
    await endStallClaims(tx, schedule.participationId);
    await tx.stallInstalment.updateMany({ where: { scheduleId: schedule.id, status: "DUE" }, data: { status: "CANCELLED" } });
    await tx.stallPaymentSchedule.update({ where: { id: schedule.id }, data: { status: "RELEASED", releasedAt: now } });
    const paid = await tx.stallInstalment.findMany({ where: { scheduleId: schedule.id, status: "PAID" }, select: { number: true, amount: true } });
    const sum = (rows: typeof paid) => rows.reduce((total, row) => total + Math.round(Number(row.amount) * 100), 0) / 100;
    const returned = sum(paid.filter((row) => schedule.missedRule === "RELEASE_REFUND_ALL" || row.number > 0));
    const kept = Math.round((sum(paid) - returned) * 100) / 100;
    const code = schedule.stall.code ? `Stall ${schedule.stall.code}` : "The stall";
    const codeInside = schedule.stall.code ? code : "the stall";
    const moneyLine = [returned > 0 ? `${money(returned)} is on its way back to you.` : "", kept > 0 ? `The deposit of ${money(kept)} is not returned, as agreed when you booked.` : ""].filter(Boolean).join(" ");
    const key = `stall-plan-released:${schedule.id}`;
    await enqueueParticipationNotification(tx, {
      type: "STALL_PLAN_RELEASED", participationId: schedule.participationId, idempotencyKey: key, eventKey: key, actorUserId: null,
      title: "Your stall was released",
      message: `${code} at "${exhibition.name}" was released because ${money(part.amount)}, due on ${dayInWords(dayKey(part.dueOn))}, was not paid. ${moneyLine}`.trim(),
      actionUrl: STALL_PLAN_PAGE,
    });
    await enqueueNotificationIntent({
      eventKey: `organizer-${key}`, idempotencyKey: `organizer-${key}`, eventType: "ORGANIZER_STALL_PLAN_RELEASED", entityType: "StallPaymentSchedule", entityId: schedule.id,
      payload: {
        organizerId: exhibition.organizerId,
        title: `${code} is free again`,
        message: `${schedule.participation.business.companyName?.trim() || "The exhibitor"} missed a payment for ${exhibition.name}, so ${codeInside} is back on sale.${returned > 0 ? ` ${money(returned)} is being returned to them.` : ""}${kept > 0 ? ` You keep the deposit of ${money(kept)}.` : ""}`,
        actionUrl: `/organizer/exhibitions/${exhibition.id}?tab=stalls`,
      },
    }, tx);
    return true;
  });
  if (!freed) return false;
  await logAudit({
    actorUserId: null, action: "stall.plan_released", entityType: "Stall", entityId: schedule.stallId,
    metadata: { exhibitionId: exhibition.id, participationId: schedule.participationId, scheduleId: schedule.id, instalmentId: part.id, missedRule: schedule.missedRule },
  });
  await offerFreedStalls(exhibition.id);
  return true;
}

/** Asks for the refunds a release owes. Each has its own key, so running this again never returns money twice. */
async function sendReleaseRefunds(scheduleId: string): Promise<void> {
  const schedule = await prisma.stallPaymentSchedule.findUnique({ where: { id: scheduleId }, include: { instalments: { where: { status: "PAID" } } } });
  if (!schedule) return;
  for (const part of schedule.instalments) {
    if (!part.paidPaymentId || (part.number === 0 && schedule.missedRule === "RELEASE_KEEP_DEPOSIT")) continue;
    try {
      await requestRefund({
        paymentId: part.paidPaymentId, reason: "ADMINISTRATIVE", reasonNote: "The stall was released after a missed payment of its payment plan",
        idempotencyKey: `stall-plan-release:${scheduleId}`, requestedByUserId: null,
      });
    } catch (error) {
      // Returned another way already, or nothing left to return. Anything else is tried again on the next run.
      if (error instanceof RefundError) continue;
      console.error(JSON.stringify({ event: "stall_plan_refund_failed", scheduleId, paymentId: part.paidPaymentId, errorName: error instanceof Error ? error.name : "unknown" }));
      return;
    }
  }
  await prisma.stallPaymentSchedule.update({ where: { id: scheduleId }, data: { refundsSentAt: new Date() } });
}

/** Everything an exhibitor paid on the plan that this payment belongs to, the deposit last. Just the payment itself when it is not on a plan. */
export async function paymentsOfSamePlan(paymentId: string): Promise<string[]> {
  const booking = await prisma.stallBooking.findUnique({ where: { paymentId }, select: { instalment: { select: { scheduleId: true } } } });
  if (!booking?.instalment) return [paymentId];
  const parts = await prisma.stallInstalment.findMany({ where: { scheduleId: booking.instalment.scheduleId, status: "PAID" }, orderBy: { number: "desc" }, select: { paidPaymentId: true } });
  const ids = parts.flatMap((part) => (part.paidPaymentId ? [part.paidPaymentId] : []));
  return ids.includes(paymentId) ? ids : [...ids, paymentId];
}
