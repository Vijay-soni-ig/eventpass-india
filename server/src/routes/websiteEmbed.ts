import { Router } from "express";
import { z } from "zod";
import { organizerIdsWithPermission } from "../lib/access";
import { logAudit } from "../lib/audit";
import { prisma } from "../lib/prisma";
import { embedDomain, MAX_EMBED_DOMAINS } from "../lib/websiteEmbed";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { profileMutationRateLimit } from "../middleware/rateLimit";

/**
 * The websites that may show an organizer's events. Reached from one of the organizer's events, and the list covers all
 * of that organizer's events. Needs event:update on the event's organizer.
 */
const router = Router();
router.use(requireAuth, requireOrganizerAccess);

async function eventOrganizer(eventId: unknown, user: NonNullable<Express.Request["user"]>) {
  const id = z.string().uuid().safeParse(eventId);
  if (!id.success) return null;
  const organizerIds = await organizerIdsWithPermission(user, "event:update");
  const event = await prisma.event.findFirst({
    where: { id: id.data, organizerId: { in: organizerIds }, archivedAt: null },
    select: { organizer: { select: { id: true, embedDomains: true } } },
  });
  return event?.organizer ?? null;
}

router.get("/", async (req, res) => {
  const organizer = await eventOrganizer(req.query.eventId, req.user!);
  if (!organizer) return res.status(404).json({ error: "Event not found" });
  return res.json({ domains: organizer.embedDomains });
});

router.post("/domains", profileMutationRateLimit, async (req, res) => {
  const organizer = await eventOrganizer(req.body?.eventId, req.user!);
  if (!organizer) return res.status(404).json({ error: "Event not found" });
  const typed = z.string().max(2000).safeParse(req.body?.website);
  const domain = typed.success ? embedDomain(typed.data) : null;
  if (!domain) return res.status(400).json({ error: "Enter your website address, for example myexpo.com" });
  // One statement decides, so two people adding at once can neither add a website twice nor pass the limit.
  const added = await prisma.$executeRaw`
    UPDATE "organizers" SET "embedDomains" = array_append("embedDomains", ${domain}), "updatedAt" = now()
    WHERE id = ${organizer.id} AND NOT (${domain} = ANY("embedDomains")) AND cardinality("embedDomains") < ${MAX_EMBED_DOMAINS}`;
  const { embedDomains } = await prisma.organizer.findUniqueOrThrow({ where: { id: organizer.id }, select: { embedDomains: true } });
  if (added === 0 && !embedDomains.includes(domain)) return res.status(409).json({ error: `You can add at most ${MAX_EMBED_DOMAINS} websites. Remove one first.` });
  if (added > 0) await logAudit({ actorUserId: req.user!.id, action: "websiteEmbed.domain_added", entityType: "Organizer", entityId: organizer.id, metadata: { domain } });
  return res.json({ domains: embedDomains });
});

router.delete("/domains/:domain", profileMutationRateLimit, async (req, res) => {
  const organizer = await eventOrganizer(req.query.eventId, req.user!);
  if (!organizer) return res.status(404).json({ error: "Event not found" });
  const removed = await prisma.$executeRaw`
    UPDATE "organizers" SET "embedDomains" = array_remove("embedDomains", ${req.params.domain}), "updatedAt" = now()
    WHERE id = ${organizer.id} AND ${req.params.domain} = ANY("embedDomains")`;
  if (removed > 0) await logAudit({ actorUserId: req.user!.id, action: "websiteEmbed.domain_removed", entityType: "Organizer", entityId: organizer.id, metadata: { domain: req.params.domain } });
  const { embedDomains } = await prisma.organizer.findUniqueOrThrow({ where: { id: organizer.id }, select: { embedDomains: true } });
  return res.json({ domains: embedDomains });
});

export default router;
