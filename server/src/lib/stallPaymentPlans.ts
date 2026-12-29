import { Prisma, type StallPlanMissedRule } from "@prisma/client";
import { z } from "zod";
import { prisma } from "./prisma";
import { localDate } from "./eventFeedback";
import { enqueueParticipationNotification } from "./exhibitorLifecycleNotificationService";

/**
 * Stall payment plans: a deposit now, the rest on dates the organizer chose. No interest and no loan: the parts are
 * the stall's own price, cut up.
 *
 * Every part is paid with its own StallBooking and Payment, so refunds, the organizer's ledger, reports and event
 * cancellation treat it like any other stall payment. The schedule is the exhibitor's own copy of the terms.
 * Lock order, everywhere: stall, then schedule. stallPlanRelease.ts sends the reminders and frees missed stalls.
 */
type Db = Prisma.TransactionClient | typeof prisma;

const DAY_MS = 24 * 60 * 60_000;
const TIMEZONE = "Asia/Kolkata";
export const MAX_INSTALMENTS = 5;

export const stallPlanDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date").refine((value) => dayKey(new Date(`${value}T00:00:00Z`)) === value, "Choose a real date");
const partSchema = z.object({ percent: z.number().int().min(1, "Each part must be at least 1%").max(99), dueOn: stallPlanDate }).strict();

export const stallPlanInput = z.object({
  enabled: z.boolean(),
  depositPercent: z.number().int().min(5, "The deposit must be at least 5%").max(95, "The deposit can be at most 95%"),
  instalments: z.array(partSchema).min(1, "Add at least one later payment").max(MAX_INSTALMENTS),
  missedRule: z.enum(["KEEP", "RELEASE_KEEP_DEPOSIT", "RELEASE_REFUND_ALL"]),
  graceDays: z.number().int().min(2).max(30),
}).strict().superRefine((plan, ctx) => {
  const total = plan.depositPercent + plan.instalments.reduce((sum, part) => sum + part.percent, 0);
  if (total !== 100) ctx.addIssue({ code: "custom", message: `The deposit and the later payments must add up to 100%. They add up to ${total}%.` });
  if (plan.instalments.some((part, index) => index > 0 && part.dueOn <= plan.instalments[index - 1].dueOn)) {
    ctx.addIssue({ code: "custom", message: "Each payment date must be after the one before it." });
  }
});
export type StallPlanInput = z.infer<typeof stallPlanInput>;

export const dayKey = (date: Date): string => (Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10));
export const addDays = (day: string, days: number): string => dayKey(new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS));
const asDate = (day: string) => new Date(`${day}T00:00:00Z`);

/** The last day a missed part can be paid before the stall is freed. Somebody told late still gets the whole next day. */
export function lastDayToPay(dueOn: string, graceDays: number, toldOn: string): string {
  const last = addDays(dueOn, graceDays);
  return last > toldOn ? last : addDays(toldOn, 1);
}

/** Dates are compared in the event's own time zone. */
export const planToday = (now: Date, timezone?: string | null) => localDate(now, timezone ?? TIMEZONE);

/** Why these dates can't work for this event, or null. */
export function planDatesProblem(plan: Pick<StallPlanInput, "instalments" | "missedRule" | "graceDays">, startsOn: string | null): string | null {
  if (!startsOn) return "Set the event's start date first.";
  const last = plan.instalments[plan.instalments.length - 1].dueOn;
  if (last > startsOn) return "Every payment must be due by the day the event starts.";
  if (plan.missedRule !== "KEEP" && addDays(last, plan.graceDays) >= startsOn) {
    return "The last payment and its extra days must end before the event starts, so that a freed stall can still be sold.";
  }
  return null;
}

export type PlanPart = { number: number; amount: number; dueOn: string };

/**
 * Cuts a total into its parts, in whole rupees: the last part takes what rounding leaves, so they always add up to the
 * total. Dates that have come already are paid with the deposit. Null when nothing is left to pay later.
 */
export function splitStallTotal(total: number, plan: Pick<StallPlanInput, "depositPercent" | "instalments">, today: string): PlanPart[] | null {
  const later = plan.instalments.filter((part) => part.dueOn > today);
  if (later.length === 0) return null;
  const paise = Math.round(total * 100);
  const laterPercent = later.reduce((sum, part) => sum + part.percent, 0);
  const share = (percent: number) => Math.floor((paise * percent) / 10_000) * 100;
  const cut = [{ percent: 100 - laterPercent, dueOn: today }, ...later];
  const amounts = cut.slice(0, -1).map((part) => share(part.percent));
  amounts.push(paise - amounts.reduce((sum, value) => sum + value, 0));
  if (amounts.some((value) => value < 100)) return null;
  return cut.map((part, number) => ({ number, amount: amounts[number] / 100, dueOn: part.dueOn }));
}

export async function stallPlansSwitchedOn(db: Db = prisma): Promise<boolean> {
  const settings = await db.platformSettings.findUnique({ where: { id: "singleton" }, select: { stallPaymentPlansEnabled: true } });
  return settings?.stallPaymentPlansEnabled === true;
}

export const parseInstalments = (value: Prisma.JsonValue): StallPlanInput["instalments"] => z.array(partSchema).catch([]).parse(value);

export type StallPlanOffer = { parts: PlanPart[]; missedRule: StallPlanMissedRule; graceDays: number };

/** What an exhibitor may choose instead of paying it all now, or null. */
export async function getStallPlanOffer(db: Db, exhibitionId: string, total: number, now = new Date()): Promise<StallPlanOffer | null> {
  const plan = await db.stallPaymentPlan.findUnique({
    where: { exhibitionId },
    include: { exhibition: { select: { startDate: true, event: { select: { startDate: true, timezone: true } } } } },
  });
  if (!plan?.enabled || !(await stallPlansSwitchedOn(db))) return null;
  const instalments = parseInstalments(plan.instalments);
  const { event, startDate } = plan.exhibition;
  const starts = event?.startDate ?? startDate;
  if (instalments.length === 0 || planDatesProblem({ ...plan, instalments }, starts ? planToday(starts, event?.timezone) : null)) return null;
  const parts = splitStallTotal(total, { depositPercent: plan.depositPercent, instalments }, planToday(now, event?.timezone));
  return parts ? { parts, missedRule: plan.missedRule, graceDays: plan.graceDays } : null;
}

/** Writes the terms down for this exhibitor. Whatever they started and never paid before is over. */
export async function createStallSchedule(tx: Prisma.TransactionClient, input: { participationId: string; stallId: string; total: number; offer: StallPlanOffer }) {
  return tx.stallPaymentSchedule.create({
    data: {
      participationId: input.participationId,
      stallId: input.stallId,
      totalAmount: input.total.toFixed(2),
      missedRule: input.offer.missedRule,
      graceDays: input.offer.graceDays,
      instalments: { create: input.offer.parts.map((part) => ({ number: part.number, amount: part.amount.toFixed(2), dueOn: asDate(part.dueOn) })) },
    },
    include: { instalments: { orderBy: { number: "asc" } } },
  });
}

/** Ends agreements: nothing more is due. What was paid is not touched here. */
export async function endStallSchedules(tx: Prisma.TransactionClient, where: Prisma.StallPaymentScheduleWhereInput): Promise<number> {
  const schedules = await tx.stallPaymentSchedule.findMany({ where: { AND: [where, { status: { in: ["PENDING", "ACTIVE", "COMPLETED"] } }] }, select: { id: true } });
  if (schedules.length === 0) return 0;
  const ids = schedules.map((schedule) => schedule.id);
  await tx.stallPaymentSchedule.updateMany({ where: { id: { in: ids } }, data: { status: "CANCELLED" } });
  await tx.stallInstalment.updateMany({ where: { scheduleId: { in: ids }, status: "DUE" }, data: { status: "CANCELLED" } });
  return ids.length;
}

/** A booking that still counts for its stall: not a part of an agreement that has ended. */
export const LIVE_STALL_BOOKING = {
  OR: [{ instalmentId: null }, { instalment: { is: { schedule: { is: { status: { in: ["PENDING", "ACTIVE", "COMPLETED"] } } } } } }],
} satisfies Prisma.StallBookingWhereInput;

/** One row for each stall taken: the whole price, or the deposit of a plan. Later parts are not another booking. */
export const FIRST_STALL_BOOKING = { OR: [{ instalmentId: null }, { instalment: { is: { number: 0 } } }] } satisfies Prisma.StallBookingWhereInput;

export const money = (amount: Prisma.Decimal | number) => {
  const value = Number(amount);
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 0, maximumFractionDigits: Number.isInteger(value) ? 0 : 2 }).format(value);
};
export const dayInWords = (day: string) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(asDate(day));

export const STALL_PLAN_PAGE = "/exhibitor-dashboard/participations";

/** The deposit is in and the stall is theirs. Runs in the payment's transaction, after the stall was locked. */
export async function startStallSchedule(tx: Prisma.TransactionClient, instalment: { id: string; scheduleId: string }, paymentId: string): Promise<string> {
  await tx.stallPaymentSchedule.update({ where: { id: instalment.scheduleId }, data: { status: "ACTIVE" } });
  await tx.stallInstalment.update({ where: { id: instalment.id }, data: { status: "PAID", paidAt: new Date(), paidPaymentId: paymentId } });
  const next = await tx.stallInstalment.findFirst({ where: { scheduleId: instalment.scheduleId, status: "DUE" }, orderBy: { number: "asc" } });
  return next ? `This was the deposit. Your next payment is ${money(next.amount)}, due on ${dayInWords(dayKey(next.dueOn))}.` : "";
}

/**
 * Books a later part as paid. Returns why the money has to go back instead, when the part was settled already or the
 * agreement has ended.
 */
export async function settleStallInstalment(
  tx: Prisma.TransactionClient,
  booking: { stallId: string; exhibitionExhibitorId: string | null },
  instalmentId: string,
  paymentId: string,
): Promise<string | null> {
  const [stall] = await tx.$queryRaw<Array<{ status: string; exhibitionExhibitorId: string | null }>>`SELECT "status"::text, "exhibitionExhibitorId" FROM "stalls" WHERE "id" = ${booking.stallId} FOR UPDATE`;
  const part = await lockSchedule(tx, instalmentId);
  if (!part || part.schedule.status !== "ACTIVE" || !booking.exhibitionExhibitorId || stall?.status !== "sold" || stall.exhibitionExhibitorId !== booking.exhibitionExhibitorId) {
    return "This payment plan had already ended when the money arrived";
  }
  if (part.status !== "DUE") return "This part of the payment plan was already paid";
  await tx.stallInstalment.update({ where: { id: part.id }, data: { status: "PAID", paidAt: new Date(), paidPaymentId: paymentId } });
  const due = await tx.stallInstalment.findMany({ where: { scheduleId: part.scheduleId, status: "DUE" }, orderBy: { number: "asc" } });
  if (due.length === 0) await tx.stallPaymentSchedule.update({ where: { id: part.scheduleId }, data: { status: "COMPLETED" } });
  const participation = await tx.exhibitionExhibitor.findUniqueOrThrow({ where: { id: booking.exhibitionExhibitorId }, select: { exhibition: { select: { name: true } } } });
  const left = due.reduce((sum, row) => sum + Math.round(Number(row.amount) * 100), 0) / 100;
  await enqueueParticipationNotification(tx, {
    type: "STALL_INSTALMENT_PAID",
    participationId: booking.exhibitionExhibitorId,
    idempotencyKey: `stall-instalment-paid:${part.id}`,
    eventKey: `stall-instalment-paid:${part.id}`,
    actorUserId: null,
    title: due.length === 0 ? "Your stall is fully paid" : "Stall payment received",
    message: due.length === 0
      ? `We received ${money(part.amount)} for your stall at "${participation.exhibition.name}". Everything is paid. Your entry pass is ready.`
      : `We received ${money(part.amount)} for your stall at "${participation.exhibition.name}". ${money(left)} is left. Next: ${money(due[0].amount)} by ${dayInWords(dayKey(due[0].dueOn))}.`,
    actionUrl: STALL_PLAN_PAGE,
  });
  return null;
}

/** Locks the schedule of a part, then reads both as they are now. Lock the stall first. */
export async function lockSchedule(tx: Prisma.TransactionClient, instalmentId: string) {
  await tx.$queryRaw`SELECT s."id" FROM "stall_payment_schedules" s JOIN "stall_instalments" i ON i."scheduleId" = s."id" WHERE i."id" = ${instalmentId} FOR UPDATE OF s`;
  return tx.stallInstalment.findUnique({ where: { id: instalmentId }, include: { schedule: true } });
}

const scheduleView = {
  id: true, status: true, totalAmount: true, missedRule: true, graceDays: true, releasedAt: true, stallId: true,
  instalments: { orderBy: { number: "asc" }, select: { id: true, number: true, amount: true, dueOn: true, status: true, paidAt: true, paidPaymentId: true, missedNoticeAt: true } },
} satisfies Prisma.StallPaymentScheduleSelect;
export const STALL_SCHEDULE_SELECT = scheduleView;
type ScheduleRow = Prisma.StallPaymentScheduleGetPayload<{ select: typeof scheduleView }>;

const sumPaise = (rows: ScheduleRow["instalments"], status: string) => rows.filter((row) => row.status === status).reduce((sum, row) => sum + Math.round(Number(row.amount) * 100), 0) / 100;

/** A schedule as the screens show it: amounts before any payment fee, dates as plain days. */
export function stallScheduleView(schedule: ScheduleRow, today: string) {
  return {
    id: schedule.id,
    stallId: schedule.stallId,
    status: schedule.status,
    total: Number(schedule.totalAmount),
    paid: sumPaise(schedule.instalments, "PAID"),
    due: sumPaise(schedule.instalments, "DUE"),
    missedRule: schedule.missedRule,
    graceDays: schedule.graceDays,
    releasedAt: schedule.releasedAt,
    instalments: schedule.instalments.map((row) => {
      const dueOn = dayKey(row.dueOn);
      const missed = row.status === "DUE" && schedule.status === "ACTIVE" && dueOn < today;
      return {
        id: row.id, number: row.number, amount: Number(row.amount), dueOn, status: row.status, paidAt: row.paidAt, paymentId: row.paidPaymentId, missed,
        payBy: missed && schedule.missedRule !== "KEEP" ? lastDayToPay(dueOn, schedule.graceDays, row.missedNoticeAt ? planToday(row.missedNoticeAt) : today) : null,
      };
    }),
  };
}
