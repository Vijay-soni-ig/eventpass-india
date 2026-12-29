import { Router, type Request } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { financialMutationRateLimit } from "../middleware/rateLimit";
import { organizerIdsWithPermission } from "../lib/access";
import { logAudit } from "../lib/audit";
import { directPaymentSettingsSchema } from "../lib/directPayments";
import { canTakePaidOrders, checkAccountCredentials, encryptSecret, modeFromKeyId, paidOrderOptionsFrom, publicAccountView } from "../lib/paymentAccounts";

const router = Router();
router.use(requireAuth, requireOrganizerAccess);

/**
 * An organizer's own Razorpay account. Ticket and stall money goes straight
 * into it; ExhibitTix never holds it.
 *
 * The organizer id in the path is never trusted on its own: it must be one of
 * the caller's own organizers with the right permission (owner only for
 * changes). Secrets are write-only: they are encrypted before storage and no
 * response or audit entry ever contains them.
 */

function webhookBaseUrl(req: Request): string {
  const configured = process.env.PUBLIC_API_BASE_URL?.trim() || process.env.APP_BASE_URL?.trim();
  if (configured) return configured;
  return `${req.protocol}://${req.get("host") ?? "localhost"}`;
}

router.get("/", async (req, res) => {
  const viewIds = await organizerIdsWithPermission(req.user!, "payment:view");
  if (viewIds.length === 0) return res.status(403).json({ error: "You do not have permission to view payment settings" });
  const manageIds = new Set(await organizerIdsWithPermission(req.user!, "paymentAccount:manage"));

  const [organizers, accounts, directSettings] = await Promise.all([
    prisma.organizer.findMany({ where: { id: { in: viewIds } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.organizerPaymentAccount.findMany({ where: { organizerId: { in: viewIds } } }),
    prisma.organizerDirectPaymentSettings.findMany({ where: { organizerId: { in: viewIds } } }),
  ]);
  const base = webhookBaseUrl(req);
  res.json({
    organizers: organizers.map((organizer) => ({
      organizer,
      canManage: manageIds.has(organizer.id),
      account: publicAccountView(accounts.find((a) => a.organizerId === organizer.id) ?? null, base),
      direct: directSettingsView(directSettings.find((d) => d.organizerId === organizer.id) ?? null),
      /** Whether buyers can pay for paid tickets right now (connected gateway or direct UPI). Same rule as checkout. */
      canTakePaidOrders: canTakePaidOrders(paidOrderOptionsFrom(
        accounts.find((a) => a.organizerId === organizer.id) ?? null,
        directSettings.find((d) => d.organizerId === organizer.id) ?? null,
      )),
    })),
  });
});

function directSettingsView(settings: { enabled: boolean; upiId: string; payeeName: string; instructions: string | null; updatedAt: Date } | null) {
  return settings
    ? { enabled: settings.enabled, upiId: settings.upiId, payeeName: settings.payeeName, instructions: settings.instructions, updatedAt: settings.updatedAt }
    : null;
}

/**
 * "Pay the organizer directly": the UPI ID buyers pay into, shown at checkout.
 * Owner only, like connecting Razorpay. Turning it off stops new direct
 * checkouts; orders already waiting for confirmation can still be confirmed.
 */
router.put("/:organizerId/direct", financialMutationRateLimit, async (req, res) => {
  const manageIds = await organizerIdsWithPermission(req.user!, "paymentAccount:manage");
  if (!manageIds.includes(req.params.organizerId)) {
    return res.status(403).json({ error: "Only the organizer's owner can change how buyers pay" });
  }
  const parsed = directPaymentSettingsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const organizerId = req.params.organizerId;
  const data = {
    enabled: parsed.data.enabled,
    upiId: parsed.data.upiId,
    payeeName: parsed.data.payeeName,
    instructions: parsed.data.instructions?.trim() || null,
    updatedByUserId: req.user!.id,
  };
  const existing = await prisma.organizerDirectPaymentSettings.findUnique({ where: { organizerId }, select: { id: true, upiId: true, enabled: true } });
  const settings = await prisma.organizerDirectPaymentSettings.upsert({
    where: { organizerId },
    create: { ...data, organizerId, createdByUserId: req.user!.id },
    update: data,
  });
  await logAudit({
    actorUserId: req.user!.id,
    action: "directPayment.settings_updated",
    entityType: "OrganizerDirectPaymentSettings",
    entityId: settings.id,
    metadata: { organizerId, enabled: settings.enabled, upiId: settings.upiId, previousUpiId: existing?.upiId ?? null, previouslyEnabled: existing?.enabled ?? null },
  });
  res.status(existing ? 200 : 201).json({ direct: directSettingsView(settings) });
});

const connectSchema = z.object({
  keyId: z.string().trim().min(1, "Enter your Razorpay Key ID").max(64),
  keySecret: z.string().trim().min(8, "Enter your Razorpay Key Secret").max(128),
  webhookSecret: z.string().trim().min(8, "Enter the webhook secret you set in Razorpay").max(128),
}).strict();

router.put("/:organizerId", financialMutationRateLimit, async (req, res) => {
  const manageIds = await organizerIdsWithPermission(req.user!, "paymentAccount:manage");
  if (!manageIds.includes(req.params.organizerId)) {
    return res.status(403).json({ error: "Only the organizer's owner can connect a payment account" });
  }
  const parsed = connectSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { keyId, keySecret, webhookSecret } = parsed.data;

  const mode = modeFromKeyId(keyId);
  if (!mode) return res.status(400).json({ error: "That is not a Razorpay Key ID. It starts with rzp_live_ or rzp_test_." });

  if (!(await checkAccountCredentials({ keyId, keySecret, webhookSecret }))) {
    return res.status(400).json({ error: "Razorpay did not accept this Key ID and Key Secret. Check them in your Razorpay dashboard and try again." });
  }

  const organizerId = req.params.organizerId;
  const existing = await prisma.organizerPaymentAccount.findUnique({ where: { organizerId }, select: { id: true, keyId: true, status: true } });
  const now = new Date();
  const data = {
    keyId,
    keySecretEncrypted: encryptSecret(keySecret),
    webhookSecretEncrypted: encryptSecret(webhookSecret),
    mode,
    status: "connected" as const,
    verifiedAt: now,
    disconnectedAt: null,
    updatedByUserId: req.user!.id,
  };

  // Payments already opened on this account keep using it (the row id stays
  // the same), so replacing keys must be for the SAME Razorpay account.
  // Switching to a different account would strand refunds on old payments.
  if (existing && existing.keyId !== keyId) {
    const openOnOld = await prisma.payment.count({ where: { paymentAccountId: existing.id } });
    if (openOnOld > 0) {
      return res.status(409).json({
        error: "Payments were already taken on your current Razorpay account, so it can't be swapped for a different one here. Contact support to move to a new account.",
        code: "PAYMENT_ACCOUNT_HAS_PAYMENTS",
      });
    }
  }

  // Connecting an account is choosing to be paid on it, so ExhibitTix stops collecting for them. Saving new keys for an
  // account that is already connected is not that choice, and leaves how they are paid alone.
  const connecting = existing?.status !== "connected";
  const { account, previousMode } = await prisma.$transaction(async (tx) => {
    const account = existing
      ? await tx.organizerPaymentAccount.update({ where: { organizerId }, data: { ...data, connectedAt: connecting ? now : undefined } })
      : await tx.organizerPaymentAccount.create({ data: { ...data, organizerId, connectedAt: now, createdByUserId: req.user!.id } });
    if (!connecting) return { account, previousMode: null };
    const before = await tx.organizer.findUniqueOrThrow({ where: { id: organizerId }, select: { paymentCollectionMode: true } });
    if (before.paymentCollectionMode === "OWN_GATEWAY") return { account, previousMode: null };
    await tx.organizer.update({ where: { id: organizerId }, data: { paymentCollectionMode: "OWN_GATEWAY" } });
    return { account, previousMode: before.paymentCollectionMode };
  });

  await logAudit({
    actorUserId: req.user!.id,
    action: existing ? "paymentAccount.updated" : "paymentAccount.connected",
    entityType: "OrganizerPaymentAccount",
    entityId: account.id,
    metadata: { organizerId, provider: account.provider, keyId, mode, previousKeyId: existing?.keyId ?? null },
  });
  if (previousMode) {
    await logAudit({
      actorUserId: req.user!.id,
      action: "payout.collection_mode_changed",
      entityType: "Organizer",
      entityId: organizerId,
      metadata: { from: previousMode, to: "OWN_GATEWAY", reason: "own_account_connected" },
    });
  }
  res.status(existing ? 200 : 201).json({ account: publicAccountView(account, webhookBaseUrl(req)) });
});

router.post("/:organizerId/disconnect", financialMutationRateLimit, async (req, res) => {
  const manageIds = await organizerIdsWithPermission(req.user!, "paymentAccount:manage");
  if (!manageIds.includes(req.params.organizerId)) {
    return res.status(403).json({ error: "Only the organizer's owner can disconnect a payment account" });
  }
  const existing = await prisma.organizerPaymentAccount.findUnique({ where: { organizerId: req.params.organizerId } });
  if (!existing) return res.status(404).json({ error: "No payment account is connected" });
  if (existing.status === "disconnected") return res.json({ account: publicAccountView(existing, webhookBaseUrl(req)) });

  // The row and its secrets stay: refunds and webhooks for payments already
  // taken on this account must keep working. Only new payments stop.
  const account = await prisma.organizerPaymentAccount.update({
    where: { id: existing.id },
    data: { status: "disconnected", disconnectedAt: new Date(), updatedByUserId: req.user!.id },
  });
  await logAudit({
    actorUserId: req.user!.id,
    action: "paymentAccount.disconnected",
    entityType: "OrganizerPaymentAccount",
    entityId: account.id,
    metadata: { organizerId: account.organizerId, keyId: account.keyId },
  });
  res.json({ account: publicAccountView(account, webhookBaseUrl(req)) });
});

export default router;
