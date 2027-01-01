import { formatMoney } from "@/lib/money";

/** Paying for a stall in parts: the shapes the server sends and the words every screen uses for them. */
export type StallPlanMissedRule = "KEEP" | "RELEASE_KEEP_DEPOSIT" | "RELEASE_REFUND_ALL";

export interface StallPlanPart { number: number; amount: number; dueOn: string }

/** What an exhibitor may choose instead of paying everything now. */
export interface StallPlanOffer {
  total: number;
  parts: StallPlanPart[];
  missedRule: StallPlanMissedRule;
  graceDays: number;
}

export interface StallScheduleInstalment extends StallPlanPart {
  id: string;
  status: "DUE" | "PAID" | "REFUNDED" | "CANCELLED";
  paidAt: string | null;
  paymentId: string | null;
  missed: boolean;
  /** For a missed part: the last day to pay it before the stall is released. */
  payBy: string | null;
}

export interface StallSchedule {
  id: string;
  stallId: string;
  status: "PENDING" | "ACTIVE" | "COMPLETED" | "RELEASED" | "CANCELLED";
  total: number;
  paid: number;
  due: number;
  missedRule: StallPlanMissedRule;
  graceDays: number;
  releasedAt: string | null;
  instalments: StallScheduleInstalment[];
}

/** A plan needs a payment date after today and by the day the event starts, so it is too late once that day has come. */
export const tooLateForPlan = (startsOn: string | null, today: string): boolean => startsOn !== null && startsOn <= today;

/** "12 Mar 2027" for a plain day, never moved by the reader's time zone. */
export const planDay = (day: string): string =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** "Deposit", "Payment 2", … */
export const planPartName = (number: number): string => (number === 0 ? "Deposit" : `Payment ${number + 1}`);

/** What happens when a payment is missed, said to the exhibitor. */
export function missedRuleForExhibitor(plan: { missedRule: StallPlanMissedRule; graceDays: number }, deposit: number): string {
  if (plan.missedRule === "KEEP") return "If you miss a date, the stall stays yours and the organizer contacts you.";
  const freed = `If a payment is more than ${plan.graceDays} days late, the stall is released.`;
  return plan.missedRule === "RELEASE_REFUND_ALL"
    ? `${freed} Everything you paid is refunded.`
    : `${freed} The deposit of ${formatMoney(deposit)} is not refunded. Anything you paid after it is.`;
}

/** The next part to pay. Parts are paid in order. */
export const nextPart = (schedule: Pick<StallSchedule, "instalments" | "status">): StallScheduleInstalment | undefined =>
  schedule.status === "ACTIVE" ? schedule.instalments.find((part) => part.status === "DUE") : undefined;

/** One exhibitor's plan as the organizer reads it in a list. */
export function scheduleSummary(schedule: StallSchedule): { text: string; tone: "ok" | "late" | "done" | "ended" } {
  if (schedule.status === "COMPLETED") return { text: "Fully paid", tone: "done" };
  if (schedule.status === "RELEASED") return { text: "Stall released", tone: "ended" };
  const next = nextPart(schedule);
  if (!next) return { text: "Ended", tone: "ended" };
  return next.missed
    ? { text: `${formatMoney(next.amount)} was due ${planDay(next.dueOn)}`, tone: "late" }
    : { text: `Next ${formatMoney(next.amount)} by ${planDay(next.dueOn)}`, tone: "ok" };
}

export interface StallPlanSettings {
  enabled: boolean;
  depositPercent: number;
  instalments: Array<{ percent: number; dueOn: string }>;
  missedRule: StallPlanMissedRule;
  graceDays: number;
}

/** Evenly cut later payments after a deposit, whole percents that always add up to 100. */
export function evenShares(depositPercent: number, count: number): number[] {
  const left = 100 - depositPercent;
  const each = Math.floor(left / count);
  return Array.from({ length: count }, (_, index) => (index === count - 1 ? left - each * (count - 1) : each));
}

const DAY_MS = 86_400_000;
const shift = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/**
 * Dates to start from: spread evenly between today and the last day that still leaves the late days before the event.
 * Empty when there is no room for that many payments.
 */
export function suggestDates(today: string, startsOn: string | null, count: number, graceDays: number): string[] {
  if (!startsOn) return Array(count).fill("");
  const last = shift(startsOn, -(graceDays + 1));
  const days = Math.round((Date.parse(last) - Date.parse(today)) / DAY_MS);
  if (days < count) return Array(count).fill("");
  return Array.from({ length: count }, (_, index) => shift(today, Math.round((days * (index + 1)) / count)));
}
