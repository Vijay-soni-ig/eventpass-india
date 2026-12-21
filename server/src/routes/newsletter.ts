import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { logAudit } from "../lib/audit";
import { requireAuth, requirePlatformAdmin } from "../middleware/auth";
import { newsletterRateLimit, publicReadRateLimit } from "../middleware/rateLimit";
import { NEWSLETTER_CONSENT_TEXT, newsletterUnsubscribeUrl, readNewsletterToken } from "../lib/newsletterConsent";

// Email sign-up for guides and product updates. The public POST is anonymous, rate limited per IP,
// honeypot protected and always answers the same way, so it cannot be used to find out who is on
// the list. Nothing is sent from here: the list is exported by a Super Admin for the newsletter tool.
export const newsletterPublicRouter = Router();
export const newsletterAdminRouter = Router();

const SOURCES = ["guides", "guide_article", "organizers_page", "website"] as const;

const subscribeSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  source: z.enum(SOURCES).default("website"),
  consent: z.literal(true, { message: "Please tick the box to get emails from ExhibitTix." }),
  // Honeypot: real people never fill this hidden field.
  website: z.string().max(200).optional(),
});

newsletterPublicRouter.post("/newsletter", newsletterRateLimit, async (req, res) => {
  const parsed = subscribeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid request" });
  const d = parsed.data;
  if (d.website?.trim()) return res.status(202).json({ accepted: true });
  try {
    // A fresh, ticked consent box is the only way back onto the list after unsubscribing.
    const row = await prisma.newsletterSubscriber.upsert({
      where: { email: d.email },
      create: { email: d.email, source: d.source, consentText: NEWSLETTER_CONSENT_TEXT },
      update: { unsubscribedAt: null, consentText: NEWSLETTER_CONSENT_TEXT, consentAt: new Date() },
      select: { id: true },
    });
    await logAudit({ actorUserId: null, action: "marketing.newsletter_subscribe", entityType: "NewsletterSubscriber", entityId: row.id, metadata: { source: d.source } });
    return res.status(202).json({ accepted: true });
  } catch (error) {
    console.error("Newsletter sign-up failed:", error);
    return res.status(500).json({ error: "Unable to save your email right now. Please try again." });
  }
});

/** The signed token in the email link is the credential; it names one address. */
newsletterPublicRouter.post("/newsletter/unsubscribe", publicReadRateLimit, async (req, res) => {
  const parsed = z.object({ token: z.string().min(10).max(600) }).safeParse(req.body ?? {});
  const email = parsed.success ? readNewsletterToken(parsed.data.token) : null;
  if (!email) return res.status(400).json({ error: "This link is not valid." });
  const row = await prisma.newsletterSubscriber.findUnique({ where: { email }, select: { id: true, unsubscribedAt: true } });
  if (row && !row.unsubscribedAt) {
    await prisma.newsletterSubscriber.update({ where: { id: row.id }, data: { unsubscribedAt: new Date() } });
    await logAudit({ actorUserId: null, action: "marketing.newsletter_unsubscribe", entityType: "NewsletterSubscriber", entityId: row.id, metadata: {} });
  }
  return res.json({ ok: true });
});

const listQuery = z.object({
  status: z.enum(["subscribed", "unsubscribed", "all"]).default("subscribed"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

newsletterAdminRouter.use(requireAuth, requirePlatformAdmin);

newsletterAdminRouter.get("/", async (req, res) => {
  const parsed = listQuery.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { status, page, limit } = parsed.data;
  const where = status === "subscribed" ? { unsubscribedAt: null } : status === "unsubscribed" ? { unsubscribedAt: { not: null } } : {};
  const [total, rows, subscribed, unsubscribed] = await Promise.all([
    prisma.newsletterSubscriber.count({ where }),
    prisma.newsletterSubscriber.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * limit, take: limit }),
    prisma.newsletterSubscriber.count({ where: { unsubscribedAt: null } }),
    prisma.newsletterSubscriber.count({ where: { unsubscribedAt: { not: null } } }),
  ]);
  // The unsubscribe link is included so the exported list can be used by a mailing tool that needs one per person.
  const items = rows.map((r) => ({ ...r, unsubscribeUrl: r.unsubscribedAt ? null : newsletterUnsubscribeUrl(r.email) }));
  res.json({ items, total, page, limit, counts: { subscribed, unsubscribed } });
});
