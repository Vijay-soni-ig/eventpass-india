import { Router } from "express";
import QRCode from "qrcode";
import { prisma } from "../lib/prisma";
import { publicSearchRateLimit } from "../middleware/rateLimit";
import { PUBLIC_EVENT_STATUSES } from "../lib/eventLifecycle";
import { publicEventUrl } from "./sitemap";

/**
 * A QR code that opens a public event's public page, for the poster in the organizer's social
 * share kit. It encodes only the public event link (the same address anyone can see), optionally
 * tagged with where the poster is shared so sales can be traced back to it. With `stall` (one of the event's own
 * stalls) it opens the hall map on that stall, for the exhibitor's stall postcard.
 */
const router = Router();

const UUID = /^[0-9a-f-]{36}$/i;
const SOURCE = /^[a-z0-9_-]{1,40}$/;

router.get("/events/:id/qr.png", publicSearchRateLimit, async (req, res) => {
  const id = req.params.id;
  if (!UUID.test(id)) return res.status(404).json({ error: "Event not found" });
  const event = await prisma.event.findFirst({
    where: { id, status: { in: [...PUBLIC_EVENT_STATUSES] }, visibility: "public", archivedAt: null },
    select: { id: true, exhibition: { select: { id: true } } },
  });
  if (!event) return res.status(404).json({ error: "Event not found" });

  let stallId: string | null = null;
  if (req.query.stall !== undefined) {
    const wanted = typeof req.query.stall === "string" && UUID.test(req.query.stall) ? req.query.stall : null;
    const stall = wanted && event.exhibition ? await prisma.stall.findFirst({ where: { id: wanted, exhibitionId: event.exhibition.id }, select: { id: true } }) : null;
    if (!stall) return res.status(404).json({ error: "Stall not found" });
    stallId = stall.id;
  }

  const url = new URL(publicEventUrl(event.id));
  if (stallId) url.searchParams.set("stall", stallId);
  const source = typeof req.query.source === "string" ? req.query.source.trim().toLowerCase() : "";
  if (SOURCE.test(source)) url.searchParams.set("utm_source", source);

  const png = await QRCode.toBuffer(url.toString(), { errorCorrectionLevel: "M", margin: 1, width: 480 });
  res.set("Cache-Control", "public, max-age=3600").type("image/png").send(png);
});

export default router;
