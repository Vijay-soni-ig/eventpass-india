import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { financialMutationRateLimit } from "../middleware/rateLimit";
import { organizerIdsWithPermission } from "../lib/access";
import { logAudit } from "../lib/audit";
import { encryptSecret } from "../lib/paymentAccounts";
import { LedgerError, cancelPayout, getOrganizerBalance, getPayoutSettings, publicPayout, requestPayout } from "../lib/organizerLedger";

const router = Router();
router.use(requireAuth, requireOrganizerAccess);

/**
 * Managed payments, organizer side (docs/product/MANAGED_PAYMENTS_PLAN.md): how the organizer is paid, where payouts
 * go, what the platform owes them, and requesting a payout. Anyone with payment:view can look; changing how money is
 * collected or paid out is owner-only (paymentAccount:manage), like connecting Razorpay. The organizer id is never
 * trusted on its own: it must be one of the caller's own organizers with the right permission.
 */

const LEDGER_MESSAGES: Record<LedgerError["code"], number> = {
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

function sendLedgerError(res: import("express").Response, error: unknown) {
  if (error instanceof LedgerError) return res.status(LEDGER_MESSAGES[error.code]).json({ error: error.message, code: error.code });
  throw error;
}

const OWNER_ONLY = "Only the organizer's owner can change how money is paid out";

async function ownerOf(req: import("express").Request, organizerId: string): Promise<boolean> {
  return (await organizerIdsWithPermission(req.user!, "paymentAccount:manage")).includes(organizerId);
}

function bankView(account: { accountHolderName: string; accountNumberLast4: string; ifsc: string; bankName: string | null; updatedAt: Date; verifiedAt?: Date | null } | null) {
  return account
    ? { verified: Boolean(account.verifiedAt), accountHolderName: account.accountHolderName, accountNumberMasked: `XXXXXX${account.accountNumberLast4}`, ifsc: account.ifsc, bankName: account.bankName, updatedAt: account.updatedAt }
    : null;
}

router.get("/", async (req, res) => {
  const viewIds = await organizerIdsWithPermission(req.user!, "payment:view");
  if (viewIds.length === 0) return res.status(403).json({ error: "You do not have permission to view payments" });
  const manageIds = new Set(await organizerIdsWithPermission(req.user!, "paymentAccount:manage"));
  const settings = await getPayoutSettings();

  const organizers = await prisma.organizer.findMany({
    where: { id: { in: viewIds } },
    select: { id: true, name: true, kycStatus: true, paymentCollectionMode: true, autoPayoutEnabled: true, payoutAccount: true },
    orderBy: { name: "asc" },
  });
  const rows = await Promise.all(organizers.map(async (organizer) => {
    const [balance, payouts] = await Promise.all([
      getOrganizerBalance(organizer.id),
      prisma.organizerPayout.findMany({
        where: { organizerId: organizer.id },
        orderBy: { requestedAt: "desc" },
        take: 25,
        select: { id: true, amount: true, status: true, automatic: true, destination: true, requestedAt: true, processedAt: true, bankReference: true, rejectionReason: true, bankDetailsSharedAt: true },
      }),
    ]);
    return {
      organizer: { id: organizer.id, name: organizer.name, kycVerified: organizer.kycStatus === "verified" },
      canManage: manageIds.has(organizer.id),
      mode: organizer.paymentCollectionMode,
      autoPayoutEnabled: organizer.autoPayoutEnabled,
      bankAccount: bankView(organizer.payoutAccount),
      balance,
      payouts: payouts.map(({ bankDetailsSharedAt, ...p }) => ({ ...p, amount: Number(p.amount), beingPaid: p.status === "REQUESTED" && bankDetailsSharedAt !== null })),
    };
  }));
  res.json({
    managedPaymentsEnabled: settings.managedPaymentsEnabled,
    holdDays: settings.payoutHoldDays,
    minimumPayoutAmount: settings.minimumPayoutAmount,
    organizers: rows,
  });
});

const modeSchema = z.object({ mode: z.enum(["OWN_GATEWAY", "PLATFORM_MANAGED"]) }).strict();

router.put("/:organizerId/mode", financialMutationRateLimit, async (req, res) => {
  const organizerId = req.params.organizerId;
  if (!(await ownerOf(req, organizerId))) return res.status(403).json({ error: OWNER_ONLY });
  const parsed = modeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const settings = await getPayoutSettings();
  if (parsed.data.mode === "PLATFORM_MANAGED" && !settings.managedPaymentsEnabled) {
    return res.status(409).json({ error: "ExhibitTix payouts are not available yet.", code: "MANAGED_PAYMENTS_OFF" });
  }
  const before = await prisma.organizer.findUnique({ where: { id: organizerId }, select: { paymentCollectionMode: true } });
  // Switching away while money is still owed is allowed: the ledger stays, and payouts keep working for what is owed.
  const updated = await prisma.organizer.update({ where: { id: organizerId }, data: { paymentCollectionMode: parsed.data.mode }, select: { paymentCollectionMode: true } });
  await logAudit({
    actorUserId: req.user!.id,
    action: "payout.collection_mode_changed",
    entityType: "Organizer",
    entityId: organizerId,
    metadata: { from: before?.paymentCollectionMode ?? null, to: updated.paymentCollectionMode },
  });
  res.json({ mode: updated.paymentCollectionMode });
});

const autoSchema = z.object({ enabled: z.boolean() }).strict();

router.put("/:organizerId/auto-payout", financialMutationRateLimit, async (req, res) => {
  const organizerId = req.params.organizerId;
  if (!(await ownerOf(req, organizerId))) return res.status(403).json({ error: OWNER_ONLY });
  const parsed = autoSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const organizer = await prisma.organizer.findUnique({ where: { id: organizerId }, select: { paymentCollectionMode: true, payoutAccount: { select: { id: true } } } });
  if (parsed.data.enabled) {
    if (organizer?.paymentCollectionMode !== "PLATFORM_MANAGED") return res.status(409).json({ error: "Choose ExhibitTix payments first.", code: "NOT_MANAGED" });
    if (!organizer.payoutAccount) return res.status(409).json({ error: "Add your bank account before turning on weekly payouts.", code: "NO_PAYOUT_ACCOUNT" });
  }
  await prisma.organizer.update({ where: { id: organizerId }, data: { autoPayoutEnabled: parsed.data.enabled } });
  await logAudit({ actorUserId: req.user!.id, action: "payout.auto_payout_changed", entityType: "Organizer", entityId: organizerId, metadata: { enabled: parsed.data.enabled } });
  res.json({ autoPayoutEnabled: parsed.data.enabled });
});

const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const bankSchema = z.object({
  accountHolderName: z.string().trim().min(2, "Enter the name on the bank account").max(120),
  accountNumber: z.string().trim().regex(/^\d{9,18}$/, "The account number must be 9 to 18 digits"),
  ifsc: z.string().trim().toUpperCase().regex(IFSC, "That IFSC code does not look right. It has 11 characters, like HDFC0001234"),
  bankName: z.string().trim().max(100).optional(),
}).strict();

router.put("/:organizerId/bank-account", financialMutationRateLimit, async (req, res) => {
  const organizerId = req.params.organizerId;
  if (!(await ownerOf(req, organizerId))) return res.status(403).json({ error: OWNER_ONLY });
  const parsed = bankSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { accountHolderName, accountNumber, ifsc, bankName } = parsed.data;
  const data = {
    accountHolderName,
    accountNumberEncrypted: encryptSecret(accountNumber),
    accountNumberLast4: accountNumber.slice(-4),
    ifsc,
    bankName: bankName || null,
    updatedByUserId: req.user!.id,
    // A new or changed account has to be checked again.
    verifiedAt: null,
    verifiedByUserId: null,
  };
  const existed = await prisma.organizerPayoutAccount.findUnique({ where: { organizerId }, select: { id: true, accountNumberLast4: true } });
  const saved = await prisma.organizerPayoutAccount.upsert({ where: { organizerId }, create: { ...data, organizerId }, update: data });
  // The audit entry never holds the account number, only the last four digits.
  await logAudit({
    actorUserId: req.user!.id,
    action: "payout.bank_account_saved",
    entityType: "OrganizerPayoutAccount",
    entityId: saved.id,
    metadata: { organizerId, last4: saved.accountNumberLast4, previousLast4: existed?.accountNumberLast4 ?? null, ifsc: saved.ifsc },
  });
  res.status(existed ? 200 : 201).json({ bankAccount: bankView(saved) });
});

const requestSchema = z.object({ amount: z.number().positive("Enter an amount greater than zero").max(100_000_000) }).strict();

router.post("/:organizerId/request", financialMutationRateLimit, async (req, res) => {
  const organizerId = req.params.organizerId;
  if (!(await ownerOf(req, organizerId))) return res.status(403).json({ error: OWNER_ONLY });
  const parsed = requestSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  try {
    const payout = await requestPayout({ organizerId, userId: req.user!.id, amount: parsed.data.amount });
    await logAudit({ actorUserId: req.user!.id, action: "payout.requested", entityType: "OrganizerPayout", entityId: payout.id, metadata: { organizerId, amount: Number(payout.amount) } });
    res.status(201).json({ payout: publicPayout(payout) });
  } catch (error) {
    return sendLedgerError(res, error);
  }
});

router.post("/:organizerId/:payoutId/cancel", financialMutationRateLimit, async (req, res) => {
  const { organizerId, payoutId } = req.params;
  if (!(await ownerOf(req, organizerId))) return res.status(403).json({ error: OWNER_ONLY });
  try {
    const payout = await cancelPayout({ payoutId, organizerId, userId: req.user!.id });
    await logAudit({ actorUserId: req.user!.id, action: "payout.cancelled", entityType: "OrganizerPayout", entityId: payout.id, metadata: { organizerId } });
    res.json({ payout: publicPayout(payout) });
  } catch (error) {
    return sendLedgerError(res, error);
  }
});

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : value instanceof Date ? value.toISOString() : String(value);
  // A leading = + - @ would be read as a formula by a spreadsheet.
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** The organizer's statement: every ledger row, newest first. */
router.get("/:organizerId/statement.csv", async (req, res) => {
  const organizerId = req.params.organizerId;
  const viewIds = await organizerIdsWithPermission(req.user!, "payment:view");
  if (!viewIds.includes(organizerId)) return res.status(403).json({ error: "You do not have permission to view payments" });
  const entries = await prisma.organizerLedgerEntry.findMany({ where: { organizerId }, orderBy: { createdAt: "desc" }, take: 5000 });
  const header = ["Date", "Type", "Amount (INR)", "Available from", "Payment", "Refund", "Payout", "Note"];
  const lines = entries.map((e) => [e.createdAt, e.type, Number(e.amount).toFixed(2), e.availableAt, e.paymentId, e.refundId, e.payoutId, e.note].map(csvCell).join(","));
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="payout-statement.csv"');
  res.send([header.map(csvCell).join(","), ...lines].join("\r\n"));
});

export default router;
