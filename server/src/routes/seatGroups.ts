import { Router } from "express";
import { z } from "zod";
import { optionalAuth, requireAuth } from "../middleware/auth";
import { eventTicketReservationRateLimit, ownSeatRateLimit, seatStateRateLimit } from "../middleware/rateLimit";
import { EntitlementError, sendEntitlementError } from "../lib/entitlementService";
import { SEAT_ERRORS } from "../lib/eventSeats";
import { TICKET_HOLD_ERRORS } from "../lib/eventTicketHolds";
import { SaleLineError } from "../lib/saleLine";
import { endSeatGroup, MAX_GROUP_SEATS, mySeatGroups, seatGroupView, SeatGroupError, startSeatGroup } from "../lib/seatGroups";

/** Booking with friends: seats kept together, a private link, and everyone pays for their own at the normal checkout. */
const router = Router();

const startSchema = z.object({ eventId: z.string().uuid(), seatIds: z.array(z.string().uuid()).min(1).max(MAX_GROUP_SEATS, `You can keep at most ${MAX_GROUP_SEATS} seats for friends`) });

router.post("/", requireAuth, eventTicketReservationRateLimit, async (req, res) => {
  const parsed = startSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  try {
    const group = await startSeatGroup({ ...parsed.data, userId: req.user!.id });
    return res.status(201).json({ token: group.token, expiresAt: group.expiresAt });
  } catch (error) {
    if (error instanceof SeatGroupError) return res.status(error.status).json({ error: { code: error.code, message: error.message, ...(error.token ? { token: error.token } : {}) } });
    if (error instanceof SaleLineError) return res.status(error.status).json({ error: { code: error.code, message: error.message } });
    if (error instanceof EntitlementError) return sendEntitlementError(res, error);
    const code = error instanceof Error ? error.message : "UNKNOWN";
    if (SEAT_ERRORS[code]) return res.status(409).json({ error: { code, message: SEAT_ERRORS[code] } });
    if (TICKET_HOLD_ERRORS[code]) return res.status(TICKET_HOLD_ERRORS[code].status).json({ error: { code, message: TICKET_HOLD_ERRORS[code].message } });
    throw error;
  }
});

router.get("/mine", requireAuth, async (req, res) => {
  res.json({ groups: await mySeatGroups(req.user!.id) });
});

router.get("/:token", seatStateRateLimit, optionalAuth, async (req, res) => {
  const group = await seatGroupView(req.params.token, req.user ?? null);
  if (!group) return res.status(404).json({ error: "Booking not found" });
  res.setHeader("Cache-Control", "private, no-store");
  return res.json({ group });
});

router.post("/:token/end", requireAuth, ownSeatRateLimit, async (req, res) => {
  try {
    await endSeatGroup(req.params.token, req.user!.id);
    return res.json({ ended: true });
  } catch (error) {
    if (error instanceof SeatGroupError) return res.status(error.status).json({ error: error.message, code: error.code });
    throw error;
  }
});

export default router;
