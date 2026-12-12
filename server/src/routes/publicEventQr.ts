import { Router } from "express";
import QRCode from "qrcode";
import { prisma } from "../lib/prisma";
import { publicSearchRateLimit } from "../middleware/rateLimit";
import { publicEventUrl } from "./sitemap";

/**
 * A QR code that opens a published event's public page, for the poster in the organizer's social
 * share kit. It encodes only the public event link (the same address anyone can see), optionally
 * tagged with where the poster is shared so sales can be traced back to it.
 */
const router = Router();

const SOURCE = /^[a-z0-9_-]{1,40}$/;

router.get("/events/:id/qr.png", publicSearchRateLimit, async (req, res) => {
  const id = req.params.id;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(404).json({ error: "Event not found" });
  const event = await prisma.event.findFirst({
    where: { id, status: "PUBLISHED", visibility: "public", archivedAt: null },
    select: { id: true },
  });
  if (!event) return res.status(404).json({ error: "Event not found" });

  const url = new URL(publicEventUrl(event.id));
  const source = typeof req.query.source === "string" ? req.query.source.trim().toLowerCase() : "";
  if (SOURCE.test(source)) url.searchParams.set("utm_source", source);

  const png = await QRCode.toBuffer(url.toString(), { errorCorrectionLevel: "M", margin: 1, width: 480 });
  res.set("Cache-Control", "public, max-age=3600").type("image/png").send(png);
});

export default router;
