import { Router } from "express";
import { z } from "zod";
import { applyUnsubscribe } from "../lib/emailUnsubscribe";
import { publicReadRateLimit } from "../middleware/rateLimit";

/**
 * Public on purpose: the signed token in the link is the credential. Mail apps call this with a
 * one-click POST (token in the query string); the website page posts the token as JSON.
 */
const router = Router();

router.post("/email-unsubscribe", publicReadRateLimit, async (req, res) => {
  const fromQuery = typeof req.query.token === "string" ? req.query.token : undefined;
  const parsed = z.object({ token: z.string().min(10).max(600).optional() }).safeParse(req.body ?? {});
  const token = fromQuery ?? (parsed.success ? parsed.data.token : undefined);
  if (!token || token.length > 600) return res.status(400).json({ error: "This link is not valid." });
  const result = await applyUnsubscribe(token);
  if (!result.ok) return res.status(400).json({ error: "This link is not valid or has expired." });
  return res.json({ ok: true, eventType: result.eventType });
});

export default router;
