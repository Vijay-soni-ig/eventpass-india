import { Router } from "express";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";
import { saveExhibitionRateLimit } from "../middleware/rateLimit";
import { publicExhibitionExists } from "../lib/publicExhibition";

/**
 * A visitor's "My route" through a public exhibition, kept with their account so it follows them to their phone at
 * the show and to their ticket. Only the visitor reads or writes their own route; nobody else ever sees it.
 */
const router = Router();
router.use(requireAuth);

/** The same cap the browser keeps (src/lib/myRoute.ts). */
export const MAX_ROUTE_STOPS = 30;

/** The visitor's saved routes, for their tickets: which event each belongs to and how many stops it has. */
router.get("/mine", async (req, res) => {
  const routes = await prisma.exhibitionRoute.findMany({
    where: { userId: req.user!.id, exhibition: { eventId: { not: null } } },
    orderBy: { updatedAt: "desc" },
    take: 50,
    select: { exhibitionId: true, stallIds: true, exhibition: { select: { eventId: true } } },
  });
  return res.json({
    routes: routes
      .filter((route) => route.stallIds.length > 0)
      .map((route) => ({ exhibitionId: route.exhibitionId, eventId: route.exhibition.eventId, stops: route.stallIds.length })),
  });
});

router.get("/:exhibitionId", async (req, res) => {
  if (!(await publicExhibitionExists(req.params.exhibitionId))) return res.status(404).json({ error: "Exhibition not found" });
  const route = await prisma.exhibitionRoute.findUnique({
    where: { exhibitionId_userId: { exhibitionId: req.params.exhibitionId, userId: req.user!.id } },
    select: { stallIds: true, updatedAt: true },
  });
  return res.json({ stallIds: route?.stallIds ?? [], updatedAt: route?.updatedAt ?? null });
});

/** Replaces the route. Ids that are not stalls of this exhibition are dropped; an empty list removes the route. */
router.put("/:exhibitionId", saveExhibitionRateLimit, async (req, res) => {
  const exhibitionId = req.params.exhibitionId;
  if (!(await publicExhibitionExists(exhibitionId))) return res.status(404).json({ error: "Exhibition not found" });
  const raw: unknown = req.body?.stallIds;
  if (!Array.isArray(raw) || raw.length > MAX_ROUTE_STOPS * 2 || !raw.every((id) => typeof id === "string" && id.length > 0 && id.length <= 64)) {
    return res.status(400).json({ error: `stallIds must be a list of up to ${MAX_ROUTE_STOPS} stall ids` });
  }
  const wanted = [...new Set(raw as string[])];
  const known = new Set(
    (await prisma.stall.findMany({ where: { exhibitionId, id: { in: wanted } }, select: { id: true } })).map((stall) => stall.id)
  );
  const stallIds = wanted.filter((id) => known.has(id)).slice(0, MAX_ROUTE_STOPS);
  const where = { exhibitionId_userId: { exhibitionId, userId: req.user!.id } };
  if (stallIds.length === 0) {
    await prisma.exhibitionRoute.deleteMany({ where: { exhibitionId, userId: req.user!.id } });
    return res.json({ stallIds: [], updatedAt: null });
  }
  const route = await prisma.exhibitionRoute.upsert({
    where,
    create: { exhibitionId, userId: req.user!.id, stallIds },
    update: { stallIds },
    select: { stallIds: true, updatedAt: true },
  });
  return res.json(route);
});

export default router;
