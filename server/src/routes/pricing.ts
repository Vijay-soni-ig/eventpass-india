import { Router } from "express";
import { z } from "zod";
import { calculatePricing } from "../lib/pricingEngine";
import { prisma } from "../lib/prisma";
import { publicReadRateLimit } from "../middleware/rateLimit";

const router = Router();

// Public, unauthenticated — pure calculation against a server-computed base
// amount the caller already knows (a ticket type's price × quantity, or a
// stall's price), never against tenant data. This is informational only:
// the frontend uses it to display an accurate price BEFORE creating a
// booking, but booking/payment creation always recalculates independently
// via the exact same calculatePricing() function — this endpoint's response
// is never trusted as the actual charge amount. See
// docs/PHASE_19A_COMMERCIAL_FOUNDATION_REPORT.md.
//
// `eventId` + `kind` select which of the Event's processing-fee settings
// applies (visitor tickets or exhibitor stalls). Only that one setting is
// read; nothing else about the Event is returned.
const quoteQuerySchema = z
  .object({
    baseAmount: z.coerce.number().min(0),
    eventId: z.string().trim().min(1).max(100).optional(),
    kind: z.enum(["ticket", "stall"]).optional(),
  })
  .refine((value) => (value.eventId === undefined) === (value.kind === undefined), {
    message: "eventId and kind must be sent together",
  });

router.get("/quote", publicReadRateLimit, async (req, res) => {
  const parsed = quoteQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  let processingFeePaidBy: "organizer" | "buyer" | undefined;
  if (parsed.data.eventId) {
    const event = await prisma.event.findFirst({
      where: { id: parsed.data.eventId, archivedAt: null },
      select: { ticketProcessingFeePaidBy: true, stallProcessingFeePaidBy: true },
    });
    if (!event) return res.status(404).json({ error: "Event not found" });
    processingFeePaidBy = parsed.data.kind === "stall" ? event.stallProcessingFeePaidBy : event.ticketProcessingFeePaidBy;
  }

  const breakdown = await calculatePricing(parsed.data.baseAmount, { processingFeePaidBy });
  res.json({ breakdown });
});

export default router;
