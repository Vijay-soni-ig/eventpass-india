import crypto from "node:crypto";
import type { WeeklyEventsSubscriber } from "@prisma/client";
import { prisma } from "./prisma";
import { appBase, apiBase } from "./emailUnsubscribe";
import { eventDays, type EmailContent } from "./emailLayout";
import { localDay } from "./eventDays";
import { sendEmailToAddress } from "./notificationProviders";
import { getPublicTicketSummaries, type PublicTicketSummary } from "../routes/public";

/**
 * "Your weekend plan": one email on Thursday with up to five events for the weekend in the person's city. Asked for on
 * the home page, confirmed from the first email, and stopped with one tap. A week with nothing on sends nothing.
 */

/** Stored with each sign-up. The form shows the same sentence (src/lib/weekendPlan.ts); a test checks that they match. */
export const WEEKEND_PLAN_CONSENT_TEXT = "One email every Thursday with events in your city. Stop any time.";

const ZONE = "Asia/Kolkata";
const DAY_MS = 86_400_000;
const SEND_FROM_HOUR = 10;
const SEND_UNTIL_HOUR = 20;
/** Few per tick, spaced out: the same worker sends tickets, and the mail service limits how many a second. */
const PER_TICK = 10;
const SPACING_MS = 550;
const MAX_EVENTS = 5;

function sign(payload: string): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET is required to sign weekend plan links");
  return crypto.createHmac("sha256", `weekend-plan:${secret}`).update(payload).digest("base64url");
}

/** Names one address and can do nothing but confirm or stop its weekly email. */
export function createWeekendPlanToken(email: string): string {
  const payload = Buffer.from(JSON.stringify({ e: email })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function readWeekendPlanToken(token: string): string | null {
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined) return null;
  const a = Buffer.from(signature);
  const b = Buffer.from(sign(payload));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { e?: unknown };
    return typeof parsed.e === "string" && parsed.e ? parsed.e : null;
  } catch {
    return null;
  }
}

export function sendWeekendPlanConfirmation(email: string, city: string | null) {
  return sendEmailToAddress({
    to: email,
    content: {
      title: "Start your weekend plan?",
      body: `Tap the button and every Thursday we'll email you what's on ${city ? `in ${city}` : "across India"} at the weekend.\n\nNot you? Do nothing, and you won't hear from us again.`,
      actionUrl: `/weekend-plan/confirm?token=${encodeURIComponent(createWeekendPlanToken(email))}`,
      reason: "Someone typed this address on the ExhibitTix home page.",
    },
  });
}

/** The Thursday it is now in India while emails may go out, else null. */
export function weekendPlanDay(now: Date): string | null {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, weekday: "short", hour: "2-digit", hourCycle: "h23" }).formatToParts(now).map((p) => [p.type, p.value]));
  const hour = Number(parts.hour);
  return parts.weekday === "Thu" && hour >= SEND_FROM_HOUR && hour < SEND_UNTIL_HOUR ? localDay(now, ZONE) : null;
}

function priceText(summary: PublicTicketSummary | undefined): string | null {
  if (!summary) return null;
  if (summary.maxPrice <= 0) return "Free";
  return summary.minPrice <= 0 ? "Free and paid tickets" : `From ₹${summary.minPrice.toLocaleString("en-IN")}`;
}

/** Events on between this Friday and Sunday that can still be booked, soonest first. */
export async function weekendPlanEvents(thursday: string, city: string | null): Promise<NonNullable<EmailContent["events"]>> {
  const from = new Date(Date.parse(`${thursday}T00:00:00.000Z`) + DAY_MS);
  const to = new Date(from.getTime() + 2 * DAY_MS);
  const rows = await prisma.event.findMany({
    where: {
      status: "PUBLISHED", visibility: "public", archivedAt: null, startDate: { lte: to },
      OR: [{ endDate: { gte: from } }, { endDate: null, startDate: { gte: from } }],
      ...(city ? { city: { equals: city, mode: "insensitive" as const } } : {}),
    },
    orderBy: [{ startDate: "asc" }, { id: "asc" }],
    take: 20,
    select: { id: true, title: true, startDate: true, endDate: true, venue: true, city: true, exhibition: { select: { id: true } }, moduleEnablements: { where: { moduleType: "TICKETING", enabled: true }, select: { id: true } } },
  });
  const prices = await getPublicTicketSummaries(rows.filter((row) => row.moduleEnablements.length > 0).map((row) => ({ id: row.id, exhibitionId: row.exhibition?.id ?? null })));
  return rows.filter((row) => !prices.get(row.id)?.soldOut).slice(0, MAX_EVENTS).map((row) => ({
    title: row.title,
    when: eventDays(row.startDate, row.endDate),
    where: [row.venue, row.city].filter(Boolean).join(", ") || null,
    price: priceText(prices.get(row.id)),
    url: `${appBase()}/event/${row.id}`,
  }));
}

/** Sends to the next few people due this Thursday. Returns how many emails went out. */
export async function runWeeklyEventsTick(now: Date = new Date(), spacingMs = SPACING_MS): Promise<number> {
  const thursday = weekendPlanDay(now);
  if (!thursday) return 0;
  const due: WeeklyEventsSubscriber[] = await prisma.weeklyEventsSubscriber.findMany({
    where: { confirmedAt: { not: null }, unsubscribedAt: null, OR: [{ lastSentWeek: null }, { lastSentWeek: { not: thursday } }] },
    // A failed send goes to the back, so one bad address never holds up the rest.
    orderBy: { updatedAt: "asc" },
    take: PER_TICK,
  });
  const byCity = new Map<string, NonNullable<EmailContent["events"]>>();
  let sent = 0;
  for (const person of due) {
    // Claimed before sending: a second worker, or a restart, never sends the same week twice.
    const claimed = await prisma.weeklyEventsSubscriber.updateMany({
      where: { id: person.id, unsubscribedAt: null, OR: [{ lastSentWeek: null }, { lastSentWeek: { not: thursday } }] },
      data: { lastSentWeek: thursday },
    });
    if (claimed.count === 0) continue;
    const key = person.city?.toLowerCase() ?? "";
    const events = byCity.get(key) ?? await weekendPlanEvents(thursday, person.city);
    byCity.set(key, events);
    if (events.length === 0) continue;
    const token = encodeURIComponent(createWeekendPlanToken(person.email));
    const result = await sendEmailToAddress({
      to: person.email,
      content: {
        title: person.city ? `Your weekend in ${person.city}` : "Your weekend plan",
        body: events.length === 1 ? "Here is what's on this weekend." : `Here are ${events.length} things to do this weekend.`,
        events,
        actionUrl: person.city ? `/events?city=${encodeURIComponent(person.city)}` : "/events",
        reason: "You get this email every Thursday because you asked for the weekend plan on ExhibitTix.",
      },
      unsubscribe: { oneClickUrl: `${apiBase()}/api/public/weekend-plan/stop?token=${token}`, pageUrl: `${appBase()}/weekend-plan/stop?token=${token}` },
    });
    if (result.success) sent += 1;
    else if (!result.suppressed) {
      await prisma.weeklyEventsSubscriber.updateMany({ where: { id: person.id, lastSentWeek: thursday }, data: { lastSentWeek: person.lastSentWeek } });
      console.error(JSON.stringify({ event: "weekly_events_email_failed", subscriberId: person.id, message: result.error }));
    }
    if (spacingMs > 0) await new Promise((resolve) => setTimeout(resolve, spacingMs));
  }
  return sent;
}
