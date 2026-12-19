import crypto from "crypto";
import type { OrganizerPaymentAccount } from "@prisma/client";
import { prisma } from "./prisma";
import { getPaymentProvider, MockPaymentProvider } from "./payments";
import { RazorpayProvider } from "./payments/razorpay";
import type { PaymentProvider } from "./payments/types";
import { getPayoutSettings, isManagedCollection } from "./organizerLedger";

/**
 * Organizer-owned payment accounts.
 *
 * Each organizer connects their own Razorpay account, so ticket and stall
 * money is collected straight into it and ExhibitTix never holds it. The
 * key secret and webhook secret are encrypted at rest with AES-256-GCM and
 * are never returned by any API.
 *
 * Which account a payment uses is decided once, when the Payment row is
 * created (Payment.paymentAccountId), and every later step (checkout
 * verification, webhooks, refunds) uses that same account. Disconnecting an
 * account only stops NEW payments from using it.
 */

export class PaymentAccountError extends Error {
  constructor(public readonly code: "PAYMENT_ACCOUNT_NOT_CONNECTED" | "PAYMENT_ACCOUNT_INVALID" | "PAYMENT_ACCOUNT_TEST_MODE_IN_PRODUCTION", message: string) {
    super(message);
  }
}

// ---------- Encryption ----------

const ENCRYPTION_VERSION = "v1";

function encryptionKey(): Buffer {
  const configured = process.env.PAYMENT_CREDENTIALS_KEY?.trim();
  if (configured) {
    const key = Buffer.from(configured, "base64");
    if (key.length !== 32) throw new Error("PAYMENT_CREDENTIALS_KEY must be 32 bytes, base64-encoded");
    return key;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("PAYMENT_CREDENTIALS_KEY is not set. Refusing to store or read organizer payment credentials in production without it.");
  }
  // Local/dev/test only: a stable key derived from the JWT secret so the app runs without extra setup.
  const fallback = process.env.JWT_SECRET || "dev-only-payment-credentials-key";
  return crypto.createHash("sha256").update(`exhibittix-payment-credentials:${fallback}`).digest();
}

export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [ENCRYPTION_VERSION, iv.toString("base64"), tag.toString("base64"), ciphertext.toString("base64")].join(":");
}

export function decryptSecret(stored: string): string {
  const [version, iv, tag, ciphertext] = stored.split(":");
  if (version !== ENCRYPTION_VERSION || !iv || !tag || !ciphertext) throw new Error("Unreadable payment credential");
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64")), decipher.final()]).toString("utf8");
}

// ---------- Credentials ----------

const KEY_ID_PATTERN = /^rzp_(test|live)_[A-Za-z0-9]{8,32}$/;

export function modeFromKeyId(keyId: string): "test" | "live" | null {
  const match = KEY_ID_PATTERN.exec(keyId.trim());
  return match ? (match[1] as "test" | "live") : null;
}

/** The provider for an organizer account. When the platform runs the mock gateway (dev/test), the account is simulated with the mock, signed with the account's own webhook secret. */
export function providerForAccount(account: Pick<OrganizerPaymentAccount, "keyId" | "keySecretEncrypted" | "webhookSecretEncrypted">): PaymentProvider & { checkCredentials(): Promise<boolean> } {
  const webhookSecret = decryptSecret(account.webhookSecretEncrypted);
  if (getPaymentProvider() instanceof MockPaymentProvider) return new MockPaymentProvider(webhookSecret);
  return new RazorpayProvider({ keyId: account.keyId, keySecret: decryptSecret(account.keySecretEncrypted), webhookSecret });
}

/** Checks the key id and secret against the gateway with one read-only call before they are saved. */
export async function checkAccountCredentials(input: { keyId: string; keySecret: string; webhookSecret: string }): Promise<boolean> {
  if (getPaymentProvider() instanceof MockPaymentProvider) return true;
  return new RazorpayProvider(input).checkCredentials();
}

// ---------- Resolution ----------

/** Platform collection (the platform's own gateway account) is only a dev/test convenience unless explicitly allowed. */
function platformCollectionAllowed(): boolean {
  return process.env.NODE_ENV !== "production" || process.env.ALLOW_PLATFORM_COLLECTION === "true";
}

type AccountGateFields = Pick<OrganizerPaymentAccount, "status" | "mode"> | null;

/**
 * The one rule for whether a NEW gateway payment can be opened for an
 * organizer, given their saved account (or none). Returns why not, or null
 * when it can. resolveCheckoutAccount and every "can this organizer sell paid
 * tickets" check use this, so the two can never disagree.
 *
 * Connected account -> yes, unless it is a test-mode account in production.
 * No connected account -> the platform's own gateway collects, but only
 * outside production (or when platform collection is explicitly allowed).
 */
export function gatewayRefusal(account: AccountGateFields): PaymentAccountError | null {
  if (account && account.status === "connected") {
    if (account.mode === "test" && process.env.NODE_ENV === "production" && process.env.ALLOW_TEST_MODE_PAYMENTS !== "true") {
      return new PaymentAccountError("PAYMENT_ACCOUNT_TEST_MODE_IN_PRODUCTION", "The organizer's payment account is in test mode and cannot take real payments.");
    }
    return null;
  }
  if (!platformCollectionAllowed()) {
    return new PaymentAccountError("PAYMENT_ACCOUNT_NOT_CONNECTED", "The organizer has not connected a payment account yet, so paid orders are not available.");
  }
  return null;
}

/**
 * Decides which account a NEW payment for this organizer is opened on.
 * Connected account -> that account. Otherwise the platform provider, but
 * only outside production (or when platform collection is explicitly
 * allowed); in production an organizer must connect their own account
 * before taking paid orders. See gatewayRefusal for the rule.
 */
export async function resolveCheckoutAccount(organizerId: string): Promise<{ provider: PaymentProvider; paymentAccountId: string | null; collectedForOrganizerId: string | null }> {
  // Managed payments: the platform's own gateway collects, and the organizer is credited in the ledger.
  if (await isManagedCollection(organizerId)) {
    return { provider: getPaymentProvider(), paymentAccountId: null, collectedForOrganizerId: organizerId };
  }
  const account = await prisma.organizerPaymentAccount.findUnique({ where: { organizerId } });
  const refusal = gatewayRefusal(account);
  if (refusal) throw refusal;
  if (account && account.status === "connected") {
    return { provider: providerForAccount(account), paymentAccountId: account.id, collectedForOrganizerId: null };
  }
  return { provider: getPaymentProvider(), paymentAccountId: null, collectedForOrganizerId: null };
}

/** How buyers can pay one organizer for a paid order: through the gateway, and/or straight to the organizer's UPI. */
export interface PaidOrderOptions {
  gateway: boolean;
  direct: boolean;
}

/** True when a buyer has at least one way to pay for a paid order. */
export function canTakePaidOrders(options: PaidOrderOptions): boolean {
  return options.gateway || options.direct;
}

/** Same as paidOrderOptions for one organizer, from rows already loaded. */
export function paidOrderOptionsFrom(account: AccountGateFields, direct: { enabled: boolean } | null): PaidOrderOptions {
  return { gateway: gatewayRefusal(account) === null, direct: Boolean(direct?.enabled) };
}

/** Payment options for several organizers at once (two queries, whatever the count). */
export async function paidOrderOptionsByOrganizer(organizerIds: string[]): Promise<Map<string, PaidOrderOptions>> {
  const ids = [...new Set(organizerIds)];
  const managed = new Set<string>();
  if (ids.length > 0 && (await getPayoutSettings()).managedPaymentsEnabled) {
    const rows = await prisma.organizer.findMany({ where: { id: { in: ids }, paymentCollectionMode: "PLATFORM_MANAGED" }, select: { id: true } });
    rows.forEach((row) => managed.add(row.id));
  }
  const [accounts, directSettings] = ids.length === 0 ? [[], []] : await Promise.all([
    prisma.organizerPaymentAccount.findMany({ where: { organizerId: { in: ids } }, select: { organizerId: true, status: true, mode: true } }),
    prisma.organizerDirectPaymentSettings.findMany({ where: { organizerId: { in: ids } }, select: { organizerId: true, enabled: true } }),
  ]);
  return new Map(ids.map((id) => {
    const options = paidOrderOptionsFrom(accounts.find((a) => a.organizerId === id) ?? null, directSettings.find((d) => d.organizerId === id) ?? null);
    return [id, managed.has(id) ? { ...options, gateway: true } : options] as const;
  }));
}

export async function paidOrderOptions(organizerId: string): Promise<PaidOrderOptions> {
  return (await paidOrderOptionsByOrganizer([organizerId])).get(organizerId)!;
}

/** Whether a buyer can pay this organizer for a paid ticket at all (gateway or direct UPI). */
export async function organizerCanTakePaidOrders(organizerId: string): Promise<boolean> {
  return canTakePaidOrders(await paidOrderOptions(organizerId));
}

const accountProviderCache = new Map<string, { updatedAt: number; provider: PaymentProvider }>();

/** The provider an existing payment was opened on. Always the same account, even after a disconnect. */
export async function getProviderForPayment(payment: { paymentAccountId: string | null }): Promise<PaymentProvider> {
  if (!payment.paymentAccountId) return getPaymentProvider();
  return getProviderForAccountId(payment.paymentAccountId);
}

export async function getProviderForAccountId(accountId: string): Promise<PaymentProvider> {
  const account = await prisma.organizerPaymentAccount.findUnique({ where: { id: accountId } });
  if (!account) throw new Error("PAYMENT_ACCOUNT_NOT_FOUND");
  const cached = accountProviderCache.get(account.id);
  if (cached && cached.updatedAt === account.updatedAt.getTime()) return cached.provider;
  const provider = providerForAccount(account);
  accountProviderCache.set(account.id, { updatedAt: account.updatedAt.getTime(), provider });
  return provider;
}

/** The safe, secret-free view of an account returned to organizers. */
export function publicAccountView(account: OrganizerPaymentAccount | null, webhookBaseUrl: string) {
  if (!account) return null;
  return {
    id: account.id,
    provider: account.provider,
    keyId: account.keyId,
    mode: account.mode,
    status: account.status,
    verifiedAt: account.verifiedAt,
    connectedAt: account.connectedAt,
    disconnectedAt: account.disconnectedAt,
    webhookUrl: `${webhookBaseUrl.replace(/\/$/, "")}/api/webhooks/payments/razorpay/accounts/${account.id}`,
  };
}
