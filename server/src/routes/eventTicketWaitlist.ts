import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { profileMutationRateLimit } from "../middleware/rateLimit";
import { isOnWaitlist, joinWaitlist, leaveWaitlist, WaitlistError } from "../lib/ticketWaitlist";

/** A signed-in visitor's own waitlist entries for sold-out ticket types. */
const router = Router();
router.use(requireAuth);

const joinSchema = z.object({ eventTicketTypeId: z.string().uuid() }).strict();

router.get("/:eventTicketTypeId", async (req, res) => {
  if (!z.string().uuid().safeParse(req.params.eventTicketTypeId).success) return res.status(404).json({ error: "Ticket type not found" });
  res.json({ onWaitlist: await isOnWaitlist(req.user!.id, req.params.eventTicketTypeId) });
});

router.post("/", profileMutationRateLimit, async (req, res) => {
  const parsed = joinSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  try {
    res.status(201).json(await joinWaitlist(req.user!.id, parsed.data.eventTicketTypeId));
  } catch (error) {
    if (error instanceof WaitlistError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

router.delete("/:eventTicketTypeId", profileMutationRateLimit, async (req, res) => {
  if (!z.string().uuid().safeParse(req.params.eventTicketTypeId).success) return res.status(404).json({ error: "Ticket type not found" });
  await leaveWaitlist(req.user!.id, req.params.eventTicketTypeId);
  res.status(204).end();
});

export default router;
