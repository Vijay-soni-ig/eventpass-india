import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requirePlatformAdmin } from "../middleware/auth";
import { platformAdminMutationRateLimit } from "../middleware/rateLimit";
import { logAudit } from "../lib/audit";

/**
 * Super Admin editor for the legal pages. Saving replaces the built-in text of that page on the public site;
 * resetting brings the built-in text back. Every save keeps the earlier text as a revision. The built-in
 * pages stay in the code as the fallback.
 */
const router = Router();
router.use(requireAuth, requirePlatformAdmin);

export const EDITABLE_PAGES = [
  { slug: "terms", title: "Terms of service", path: "/terms" },
  { slug: "privacy", title: "Privacy policy", path: "/privacy" },
  { slug: "refund-policy", title: "Refund and cancellation policy", path: "/refund-policy" },
] as const;
const slugs = EDITABLE_PAGES.map((p) => p.slug) as string[];

router.get("/", async (_req, res) => {
  const rows = await prisma.sitePage.findMany({ select: { slug: true, updatedAt: true } });
  res.json({ pages: EDITABLE_PAGES.map((p) => ({ ...p, customUpdatedAt: rows.find((r) => r.slug === p.slug)?.updatedAt ?? null })) });
});

router.get("/:slug", async (req, res) => {
  if (!slugs.includes(req.params.slug)) return res.status(404).json({ error: "Page not found" });
  const [page, revisions] = await Promise.all([
    prisma.sitePage.findUnique({ where: { slug: req.params.slug } }),
    prisma.sitePageRevision.findMany({ where: { slug: req.params.slug }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, body: true, note: true, createdAt: true } }),
  ]);
  res.json({ body: page?.body ?? null, updatedAt: page?.updatedAt ?? null, revisions });
});

const saveSchema = z.object({
  body: z.string().trim().min(100, "The page text is too short (at least 100 characters)").max(80000),
  note: z.string().trim().min(5, "Say what changed and why (at least 5 characters)").max(300),
}).strict();

router.put("/:slug", platformAdminMutationRateLimit, async (req, res) => {
  if (!slugs.includes(req.params.slug)) return res.status(404).json({ error: "Page not found" });
  const parsed = saveSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { body, note } = parsed.data;
  const page = await prisma.$transaction(async (tx) => {
    await tx.sitePageRevision.create({ data: { slug: req.params.slug, body, editedByUserId: req.user!.id, note } });
    return tx.sitePage.upsert({
      where: { slug: req.params.slug },
      create: { slug: req.params.slug, body, updatedByUserId: req.user!.id },
      update: { body, updatedByUserId: req.user!.id },
    });
  });
  await logAudit({ actorUserId: req.user!.id, action: "platform.site_page_saved", entityType: "SitePage", entityId: req.params.slug, metadata: { note, length: body.length } });
  res.json({ updatedAt: page.updatedAt });
});

const resetSchema = z.object({ note: z.string().trim().min(5, "Say why (at least 5 characters)").max(300) }).strict();

router.post("/:slug/reset", platformAdminMutationRateLimit, async (req, res) => {
  if (!slugs.includes(req.params.slug)) return res.status(404).json({ error: "Page not found" });
  const parsed = resetSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const existing = await prisma.sitePage.findUnique({ where: { slug: req.params.slug } });
  if (existing) {
    await prisma.$transaction([
      prisma.sitePageRevision.create({ data: { slug: req.params.slug, body: existing.body, editedByUserId: req.user!.id, note: `Switched back to built-in text: ${parsed.data.note}` } }),
      prisma.sitePage.delete({ where: { slug: req.params.slug } }),
    ]);
  }
  await logAudit({ actorUserId: req.user!.id, action: "platform.site_page_reset", entityType: "SitePage", entityId: req.params.slug, metadata: { note: parsed.data.note } });
  res.json({ ok: true });
});

export default router;
