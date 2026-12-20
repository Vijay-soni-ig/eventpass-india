import { Router } from "express";
import { applyRazorpayXPayoutEvent } from "../lib/organizerPayoutRail";
import { parseRazorpayXPayoutEvent, razorpayXConfigFromEnv, verifyRazorpayXWebhook } from "../lib/payments/razorpayX";

const router = Router();

/**
 * RazorpayX tells us how a payout ended (processed, failed, reversed). Signed with RAZORPAYX_WEBHOOK_SECRET,
 * mounted with express.raw(). Applying an event twice changes nothing.
 */
router.post("/razorpayx", async (req, res) => {
  const config = razorpayXConfigFromEnv();
  if (!config) return res.status(404).json({ error: "Not available" });
  const rawBody = req.body as Buffer;
  const signature = req.headers["x-razorpay-signature"];
  if (!Buffer.isBuffer(rawBody) || !verifyRazorpayXWebhook(rawBody, Array.isArray(signature) ? signature[0] : signature, config.webhookSecret)) {
    return res.status(400).json({ error: "Invalid webhook signature" });
  }
  let event;
  try {
    event = parseRazorpayXPayoutEvent(rawBody);
  } catch {
    return res.status(400).json({ error: "Invalid webhook payload" });
  }
  if (!event) return res.json({ ok: true, ignored: true });
  const applied = await applyRazorpayXPayoutEvent(event);
  res.json({ ok: true, outcome: applied?.outcome ?? "unknown_payout" });
});

export default router;
