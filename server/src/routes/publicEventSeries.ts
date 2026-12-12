import { Router } from "express";
import { prisma } from "../lib/prisma";
import { publicSearchRateLimit } from "../middleware/rateLimit";

/**
 * The other dates of an event that belongs to a series (a weekly workshop, a multi-city tour): the
 * upcoming published, public ones, including this event. Nothing is returned for an event that is
 * not in a series or whose series has nothing else to show.
 */
const router = Router();

router.get("/events/:id/series", publicSearchRateLimit, async (req, res) => {
  const id = req.params.id;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.json({ series: null });
  const membership = await prisma.eventSeriesEvent.findUnique({ where: { eventId: id }, select: { seriesId: true, series: { select: { name: true } } } });
  if (!membership) return res.json({ series: null });

  const today = new Date(new Date().toISOString().slice(0, 10));
  const members = await prisma.eventSeriesEvent.findMany({
    where: {
      seriesId: membership.seriesId,
      event: { status: "PUBLISHED", visibility: "public", archivedAt: null, OR: [{ endDate: null }, { endDate: { gte: today } }] },
    },
    orderBy: [{ event: { startDate: { sort: "asc", nulls: "last" } } }, { position: "asc" }],
    take: 24,
    select: { event: { select: { id: true, title: true, startDate: true, endDate: true, city: true, venue: true } } },
  });
  const events = members.map((m) => m.event);
  if (events.filter((e) => e.id !== id).length === 0) return res.json({ series: null });
  res.json({ series: { name: membership.series.name, events } });
});

export default router;
