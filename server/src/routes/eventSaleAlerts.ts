import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { profileMutationRateLimit } from "../middleware/rateLimit";
import { hasSaleAlert, joinSaleAlert, leaveSaleAlert, SaleAlertError } from "../lib/saleAlerts";

/** A signed-in visitor's own "Notify me when sales open" alerts. */
const router = Router();
router.use(requireAuth);

const eventIdSchema = z.string().trim().min(1).max(100);
const joinSchema = z.object({ eventId: eventIdSchema }).strict();

router.get("/:eventId", async (req, res) => {
  if (!eventIdSchema.safeParse(req.params.eventId).success) return res.status(404).json({ error: "Event not found" });
  res.json({ on: await hasSaleAlert(req.user!.id, req.params.eventId) });
});

router.post("/", profileMutationRateLimit, async (req, res) => {
  const parsed = joinSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  try {
    res.status(201).json(await joinSaleAlert(req.user!.id, parsed.data.eventId));
  } catch (error) {
    if (error instanceof SaleAlertError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

router.delete("/:eventId", profileMutationRateLimit, async (req, res) => {
  if (!eventIdSchema.safeParse(req.params.eventId).success) return res.status(404).json({ error: "Event not found" });
  await leaveSaleAlert(req.user!.id, req.params.eventId);
  res.status(204).end();
});

export default router;
