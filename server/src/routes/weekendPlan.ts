import { Router, type Request } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { logAudit } from "../lib/audit";
import { normalizeCity } from "../lib/bannerSlots";
import { newsletterRateLimit, publicReadRateLimit } from "../middleware/rateLimit";
import { WEEKEND_PLAN_CONSENT_TEXT, readWeekendPlanToken, sendWeekendPlanConfirmation } from "../lib/weeklyEvents";

// "Your weekend plan" on the home page. Anonymous, rate limited per IP, honeypot protected, and always the same answer, so
// it cannot tell who is on the list. The address gets nothing weekly until its owner confirms from the email.
const router = Router();

const RESEND_AFTER_MS = 60 * 60 * 1000;

const signUp = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  city: z.string().trim().max(120).nullish(),
  // Honeypot: real people never fill this hidden field.
  website: z.string().max(200).optional(),
});

/** Our own spelling of a city we know, else null: the name goes into an email, so free text never may. */
async function knownCity(value: string | null): Promise<string | null> {
  const city = normalizeCity(value);
  if (!city) return null;
  const listed = await prisma.city.findFirst({ where: { active: true, OR: [{ name: { equals: city, mode: "insensitive" } }, { aliases: { has: city.toLowerCase() } }] }, select: { name: true } });
  return listed?.name ?? null;
}

router.post("/weekend-plan", newsletterRateLimit, async (req, res) => {
  const parsed = signUp.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Enter a valid email address." });
  const { email, website } = parsed.data;
  const city = await knownCity(parsed.data.city ?? null);
  if (website?.trim()) return res.status(202).json({ accepted: true });
  const existing = await prisma.weeklyEventsSubscriber.findUnique({ where: { email } });
  if (existing?.confirmedAt && !existing.unsubscribedAt) return res.status(202).json({ accepted: true });
  // One confirmation email an hour at most, whoever keeps typing the address.
  if (existing && Date.now() - existing.consentAt.getTime() < RESEND_AFTER_MS) return res.status(202).json({ accepted: true });
  const result = await sendWeekendPlanConfirmation(email, city);
  if (!result.success && !result.suppressed) {
    console.error(JSON.stringify({ event: "weekend_plan_confirmation_failed", message: result.error }));
    return res.status(503).json({ error: "We couldn't send the email right now. Please try again in a few minutes." });
  }
  const consent = { city, consentText: WEEKEND_PLAN_CONSENT_TEXT, consentAt: new Date(), confirmedAt: null };
  const row = await prisma.weeklyEventsSubscriber.upsert({ where: { email }, create: { email, ...consent }, update: consent, select: { id: true } });
  await logAudit({ actorUserId: null, action: "marketing.weekend_plan_requested", entityType: "WeeklyEventsSubscriber", entityId: row.id, metadata: {} });
  return res.status(202).json({ accepted: true });
});

/** From the website's page (JSON), or a mail app's one-click stop (query string). */
function addressFrom(req: Request): string | null {
  const parsed = z.object({ token: z.string().min(10).max(600) }).safeParse(typeof req.query.token === "string" ? { token: req.query.token } : req.body ?? {});
  return parsed.success ? readWeekendPlanToken(parsed.data.token) : null;
}

router.post("/weekend-plan/confirm", publicReadRateLimit, async (req, res) => {
  const email = addressFrom(req);
  const row = email ? await prisma.weeklyEventsSubscriber.findUnique({ where: { email } }) : null;
  if (!row) return res.status(400).json({ error: "This link is not valid." });
  if (!row.confirmedAt || row.unsubscribedAt) {
    await prisma.weeklyEventsSubscriber.update({ where: { id: row.id }, data: { confirmedAt: new Date(), unsubscribedAt: null } });
    await logAudit({ actorUserId: null, action: "marketing.weekend_plan_confirmed", entityType: "WeeklyEventsSubscriber", entityId: row.id, metadata: {} });
  }
  return res.json({ ok: true, city: row.city });
});

router.post("/weekend-plan/stop", publicReadRateLimit, async (req, res) => {
  const email = addressFrom(req);
  if (!email) return res.status(400).json({ error: "This link is not valid." });
  const row = await prisma.weeklyEventsSubscriber.findUnique({ where: { email }, select: { id: true, unsubscribedAt: true } });
  if (row && !row.unsubscribedAt) {
    await prisma.weeklyEventsSubscriber.update({ where: { id: row.id }, data: { unsubscribedAt: new Date() } });
    await logAudit({ actorUserId: null, action: "marketing.weekend_plan_stopped", entityType: "WeeklyEventsSubscriber", entityId: row.id, metadata: {} });
  }
  return res.json({ ok: true });
});

export default router;
