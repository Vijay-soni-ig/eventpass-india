import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { logAudit } from "../lib/audit";
import { platformAdminMutationRateLimit } from "../middleware/rateLimit";
import { decryptSecret } from "../lib/paymentAccounts";
import { checkPayoutWithRazorpayX, isRazorpayXConfigured, notifyPayoutOutcome, sendPayoutViaRazorpayX } from "../lib/organizerPayoutRail";
import { LedgerError, getBalancesByOrganizer, getOrganizerBalance, getPayoutSettings, markBankDetailsShared, markPayoutPaid, payoutHoldReasons, rejectPayout, runAutoPayouts } from "../lib/organizerLedger";

/**
 * Platform admin: managed payments (docs/product/MANAGED_PAYMENTS_PLAN.md). Mounted under /api/platform at
 * /payouts, so requireAuth + requirePlatformAdmin come from the parent router.
 *
 * The queue shows masked bank details. The full account number only leaves the server in the CSV export and the
 * per-payout "details" call, and each of those writes an audit entry: paying someone means seeing their account.
 */
const router = Router();

const STATUS_CODES: Record<LedgerError["code"], number> = {
  MANAGED_PAYMENTS_OFF: 409,
  NOT_MANAGED: 409,
  NO_PAYOUT_ACCOUNT: 409,
  ORGANIZER_NOT_VERIFIED: 409,
  ORGANIZER_SUSPENDED: 409,
  BANK_NOT_VERIFIED: 409,
  BELOW_MINIMUM: 400,
  INSUFFICIENT_BALANCE: 400,
  INVALID_AMOUNT: 400,
  PAYOUT_NOT_FOUND: 404,
  PAYOUT_NOT_OPEN: 409,
  RAIL_OFF: 409,
  RAIL_REFUSED: 502,
  RAIL_UNSURE: 502,
};

function ledgerFailure(res: import("express").Response, error: unknown) {
  if (error instanceof LedgerError) return res.status(STATUS_CODES[error.code]).json({ error: error.message, code: error.code });
  throw error;
}

const notifyOrganizer = notifyPayoutOutcome;

const statusSchema = z.enum(["REQUESTED", "PROCESSING", "PAID", "REJECTED", "CANCELLED"]);

router.get("/", async (req, res) => {
  const parsed = statusSchema.optional().safeParse(req.query.status);
  if (!parsed.success) return res.status(400).json({ error: "Unknown status" });
  const payouts = await prisma.organizerPayout.findMany({
    where: parsed.data ? { status: parsed.data } : {},
    orderBy: { requestedAt: parsed.data === "REQUESTED" || !parsed.data ? "asc" : "desc" },
    take: 200,
    select: { id: true, organizerId: true, organizer: { select: { name: true } }, amount: true, status: true, rail: true, providerPayoutId: true, automatic: true, destination: true, requestedAt: true, processedAt: true, bankReference: true, rejectionReason: true, bankDetailsSharedAt: true },
  });
  const holds = await payoutHoldReasons(payouts.filter((p) => p.status === "REQUESTED").map((p) => p.organizerId));
  const settings = await getPayoutSettings();
  res.json({
    settings,
    razorpayXAvailable: isRazorpayXConfigured(),
    payouts: payouts.map(({ organizer, amount, providerPayoutId, ...rest }) => ({ ...rest, sentToBank: providerPayoutId !== null, organizerName: organizer.name, amount: Number(amount), holdReason: rest.status === "REQUESTED" ? holds.get(rest.organizerId) ?? null : null })),
  });
});

/** What the platform owes each organizer, and in total: the number finance checks against the bank. */
router.get("/balances", async (_req, res) => {
  const [balances, requested] = await Promise.all([
    getBalancesByOrganizer(),
    prisma.organizerPayout.groupBy({ by: ["organizerId"], where: { status: { in: ["REQUESTED", "PROCESSING"] } }, _sum: { amount: true } }),
  ]);
  // Money held for an open dispute is still owed, just not payable, so it counts as held here.
  const rows = [...balances].map(([organizerId, b]) => ({ organizerId, available: b.available, pending: b.pending + b.disputeHold }));
  const names = await prisma.organizer.findMany({ where: { id: { in: rows.map((r) => r.organizerId) } }, select: { id: true, name: true } });
  const nameOf = new Map(names.map((n) => [n.id, n.name]));
  const requestedOf = new Map(requested.map((r) => [r.organizerId, Number(r._sum.amount ?? 0)]));
  const organizers = rows
    .map((r) => ({ organizerId: r.organizerId, organizerName: nameOf.get(r.organizerId) ?? "", available: r.available, pending: r.pending, requested: requestedOf.get(r.organizerId) ?? 0 }))
    .sort((a, b) => b.available + b.pending - (a.available + a.pending));
  const totals = organizers.reduce((t, o) => ({ available: t.available + o.available, pending: t.pending + o.pending, requested: t.requested + o.requested }), { available: 0, pending: 0, requested: 0 });
  res.json({
    organizers,
    totals: { available: Math.round(totals.available * 100) / 100, pending: Math.round(totals.pending * 100) / 100, requested: Math.round(totals.requested * 100) / 100 },
  });
});

const settingsSchema = z.object({
  managedPaymentsEnabled: z.boolean().optional(),
  payoutHoldDays: z.number().int().min(0).max(90).optional(),
  minimumPayoutAmount: z.number().min(1).max(1_000_000).optional(),
}).strict();

router.put("/settings", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const before = await getPayoutSettings();
  const data = { ...parsed.data, updatedByUserId: req.user!.id };
  await prisma.platformSettings.upsert({ where: { id: "singleton" }, update: data, create: { id: "singleton", ...data } });
  const after = await getPayoutSettings();
  await logAudit({ actorUserId: req.user!.id, action: "payout.settings_changed", entityType: "PlatformSettings", entityId: "singleton", metadata: { before, after } });
  res.json({ settings: after });
});

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

/**
 * Open requests with full bank details, for a bank's bulk-transfer upload. Audited. Leaves out requests that must not
 * be paid now (suspended, no longer verified, or the money has since been refunded or disputed).
 */
router.get("/export.csv", async (req, res) => {
  const waiting = await prisma.organizerPayout.findMany({ where: { status: "REQUESTED" }, select: { id: true, organizerId: true } });
  const holds = await payoutHoldReasons(waiting.map((p) => p.organizerId));
  const ids = waiting.filter((p) => !holds.has(p.organizerId)).map((p) => p.id);
  await markBankDetailsShared(ids);
  // Read after marking: a request cancelled a moment ago is not in the file.
  const payouts = await prisma.organizerPayout.findMany({
    where: { id: { in: ids }, status: "REQUESTED" },
    orderBy: { requestedAt: "asc" },
    select: { id: true, amount: true, destination: true, accountNumberEncrypted: true, requestedAt: true, organizer: { select: { name: true } } },
  });
  const header = ["Payout id", "Organizer", "Amount (INR)", "Account holder", "Account number", "IFSC", "Bank", "Requested"];
  const lines = payouts.map((p) => {
    const destination = p.destination as { accountHolderName?: string; ifsc?: string; bankName?: string | null };
    return [p.id, p.organizer.name, Number(p.amount).toFixed(2), destination.accountHolderName, decryptSecret(p.accountNumberEncrypted), destination.ifsc, destination.bankName, p.requestedAt.toISOString()].map(csvCell).join(",");
  });
  await logAudit({ actorUserId: req.user!.id, action: "payout.export_downloaded", entityType: "OrganizerPayout", entityId: "bulk", metadata: { count: payouts.length, leftOut: waiting.length - ids.length } });
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="payouts-to-pay.csv"');
  res.send([header.map(csvCell).join(","), ...lines].join("\r\n"));
});

router.post("/run-weekly", platformAdminMutationRateLimit, async (req, res) => {
  const result = await runAutoPayouts();
  await logAudit({ actorUserId: req.user!.id, action: "payout.weekly_run", entityType: "Payout", entityId: "weekly", metadata: { ...result } });
  res.json(result);
});

/** The full account number for one payout, so the admin can make the transfer. Audited; a waiting request can no longer be cancelled. */
router.get("/:id/details", async (req, res) => {
  await markBankDetailsShared([req.params.id]);
  const payout = await prisma.organizerPayout.findUnique({
    where: { id: req.params.id },
    select: { id: true, status: true, destination: true, accountNumberEncrypted: true },
  });
  if (!payout) return res.status(404).json({ error: "Payout not found" });
  await logAudit({ actorUserId: req.user!.id, action: "payout.bank_details_viewed", entityType: "OrganizerPayout", entityId: payout.id, metadata: {} });
  res.json({ destination: { ...(payout.destination as object), accountNumber: decryptSecret(payout.accountNumberEncrypted) } });
});

const paidSchema = z.object({ bankReference: z.string().trim().min(3, "Enter the bank reference (UTR) for this transfer").max(100) }).strict();

router.post("/:id/mark-paid", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = paidSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  try {
    const payout = await markPayoutPaid({ payoutId: req.params.id, adminUserId: req.user!.id, bankReference: parsed.data.bankReference });
    await logAudit({ actorUserId: req.user!.id, action: "payout.paid", entityType: "OrganizerPayout", entityId: payout.id, metadata: { organizerId: payout.organizerId, amount: Number(payout.amount), bankReference: payout.bankReference } });
    await notifyOrganizer("PAYOUT_PAID", payout.id, req.user!.id, { organizerId: payout.organizerId, amount: Number(payout.amount).toFixed(2), bankReference: payout.bankReference ?? "" });
    res.json({ payout: { id: payout.id, status: payout.status, bankReference: payout.bankReference, processedAt: payout.processedAt } });
  } catch (error) {
    return ledgerFailure(res, error);
  }
});

router.post("/:id/check-razorpay", platformAdminMutationRateLimit, async (req, res) => {
  try {
    const result = await checkPayoutWithRazorpayX({ payoutId: req.params.id });
    await logAudit({ actorUserId: req.user!.id, action: "payout.checked_razorpayx", entityType: "OrganizerPayout", entityId: req.params.id, metadata: { razorpayStatus: result.razorpayStatus, outcome: result.outcome } });
    res.json(result);
  } catch (error) {
    return ledgerFailure(res, error);
  }
});

const rejectSchema = z.object({ reason: z.string().trim().min(3, "Tell the organizer why").max(300) }).strict();

router.post("/:id/send-razorpay", platformAdminMutationRateLimit, async (req, res) => {
  try {
    const payout = await sendPayoutViaRazorpayX({ payoutId: req.params.id, adminUserId: req.user!.id });
    await logAudit({ actorUserId: req.user!.id, action: "payout.sent_razorpayx", entityType: "OrganizerPayout", entityId: payout.id, metadata: { organizerId: payout.organizerId, amount: Number(payout.amount), providerPayoutId: payout.providerPayoutId } });
    res.json({ payout: { id: payout.id, status: payout.status, rail: payout.rail } });
  } catch (error) {
    return ledgerFailure(res, error);
  }
});

router.post("/:id/reject", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = rejectSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  try {
    const payout = await rejectPayout({ payoutId: req.params.id, adminUserId: req.user!.id, reason: parsed.data.reason });
    await logAudit({ actorUserId: req.user!.id, action: "payout.rejected", entityType: "OrganizerPayout", entityId: payout.id, metadata: { organizerId: payout.organizerId, amount: Number(payout.amount), reason: parsed.data.reason } });
    await notifyOrganizer("PAYOUT_DECLINED", payout.id, req.user!.id, { organizerId: payout.organizerId, amount: Number(payout.amount).toFixed(2), reason: parsed.data.reason });
    res.json({ payout: { id: payout.id, status: payout.status, rejectionReason: payout.rejectionReason, processedAt: payout.processedAt } });
  } catch (error) {
    return ledgerFailure(res, error);
  }
});

/** One organizer's balance, for the admin's organizer view. */
router.get("/organizers/:organizerId/balance", async (req, res) => {
  const exists = await prisma.organizer.findUnique({ where: { id: req.params.organizerId }, select: { id: true } });
  if (!exists) return res.status(404).json({ error: "Organizer not found" });
  res.json({ balance: await getOrganizerBalance(req.params.organizerId) });
});

/**
 * Bank accounts waiting for an admin check. The admin compares the holder name with the organizer's name and KYC
 * details; until then the organizer cannot request a payout. Only masked details are listed.
 */
router.get("/bank-accounts", async (_req, res) => {
  const accounts = await prisma.organizerPayoutAccount.findMany({
    where: { verifiedAt: null },
    orderBy: { updatedAt: "asc" },
    take: 200,
    select: { organizerId: true, accountHolderName: true, accountNumberLast4: true, ifsc: true, bankName: true, updatedAt: true, organizer: { select: { name: true, kycStatus: true, pan: true, businessType: true } } },
  });
  res.json({
    accounts: accounts.map(({ organizer, accountNumberLast4, ...rest }) => {
      const pan = organizer.pan;
      return {
      ...rest,
      accountNumberMasked: `XXXXXX${accountNumberLast4}`,
      organizerName: organizer.name,
      kycVerified: organizer.kycStatus === "verified",
      businessType: organizer.businessType,
      panLast4: pan ? String(pan).slice(-4) : null,
    };
    }),
  });
});

/** `updatedAt` is the version the admin was shown, so an account swapped in the meantime is never confirmed unseen. */
const verifySchema = z.object({ updatedAt: z.string().datetime() }).strict();

router.post("/bank-accounts/:organizerId/verify", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = verifySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Reload the page and check the account again" });
  const account = await prisma.organizerPayoutAccount.findUnique({ where: { organizerId: req.params.organizerId }, select: { id: true, verifiedAt: true, accountHolderName: true, accountNumberLast4: true, organizer: { select: { name: true } } } });
  if (!account) return res.status(404).json({ error: "This organizer has no bank account saved" });
  if (!account.verifiedAt) {
    const confirmed = await prisma.organizerPayoutAccount.updateMany({
      where: { id: account.id, verifiedAt: null, updatedAt: new Date(parsed.data.updatedAt) },
      data: { verifiedAt: new Date(), verifiedByUserId: req.user!.id },
    });
    if (confirmed.count === 0) return res.status(409).json({ error: "The bank account was changed after you opened this page. Check the new details first.", code: "BANK_ACCOUNT_CHANGED" });
    await logAudit({ actorUserId: req.user!.id, action: "payout.bank_account_verified", entityType: "OrganizerPayoutAccount", entityId: account.id, metadata: { organizerId: req.params.organizerId, holder: account.accountHolderName, organizerName: account.organizer.name, last4: account.accountNumberLast4 } });
  }
  res.json({ verified: true });
});

export default router;
