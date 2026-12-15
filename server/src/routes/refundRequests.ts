import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { profileMutationRateLimit } from "../middleware/rateLimit";
import { RefundRequestError, createRefundRequest, createRefundRequestSchema, listMyRefundRequests, withdrawRefundRequest } from "../lib/refundRequests";

/** Visitor and exhibitor side of refund requests. The organizer decides in routes/organizerPayments.ts. */
const router = Router();
router.use(requireAuth);

router.get("/mine", async (req, res) => {
  res.json({ requests: await listMyRefundRequests(req.user!) });
});

router.post("/", profileMutationRateLimit, async (req, res) => {
  const parsed = createRefundRequestSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  try {
    const request = await createRefundRequest(req.user!, parsed.data);
    res.status(201).json({ request: { id: request.id, status: request.status, kind: request.kind, createdAt: request.createdAt } });
  } catch (error) {
    if (error instanceof RefundRequestError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

router.post("/:id/withdraw", profileMutationRateLimit, async (req, res) => {
  try {
    await withdrawRefundRequest(req.user!, req.params.id);
    res.json({ withdrawn: true });
  } catch (error) {
    if (error instanceof RefundRequestError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

export default router;
