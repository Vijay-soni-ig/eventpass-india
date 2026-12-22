import crypto from "crypto";

/**
 * RazorpayX payouts: sends money from the platform's RazorpayX account to an organizer's bank account.
 * Needs RAZORPAYX_ACCOUNT_NUMBER (the RazorpayX virtual account) plus the platform's Razorpay key id and secret
 * (RazorpayX uses the same keys), and RAZORPAYX_WEBHOOK_SECRET for the result notices.
 * This only makes the HTTP calls; deciding what to pay and recording it lives in lib/organizerPayoutRail.ts.
 */

const BASE_URL = "https://api.razorpay.com/v1";

export class RazorpayXError extends Error {
  constructor(
    message: string,
    /** True when the request itself was refused, so nothing was sent and it is safe to try something else. */
    readonly definitive: boolean,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = "RazorpayXError";
  }
}

/** 4xx answers about the caller or the moment (keys, timeouts, conflicts, throttling), which say nothing about an earlier attempt. */
const NOT_A_REFUSAL = new Set([401, 403, 408, 409, 425, 429]);

/** IMPS carries at most ₹5 lakh a transfer; NEFT has no upper limit. */
const IMPS_LIMIT_RUPEES = 500_000;

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{ status: number; ok: boolean; json(): Promise<unknown> }>;

export interface RazorpayXConfig {
  keyId: string;
  keySecret: string;
  accountNumber: string;
  webhookSecret: string;
}

export function razorpayXConfigFromEnv(env: NodeJS.ProcessEnv = process.env): RazorpayXConfig | null {
  const keyId = env.RAZORPAY_KEY_ID;
  const keySecret = env.RAZORPAY_KEY_SECRET;
  const accountNumber = env.RAZORPAYX_ACCOUNT_NUMBER;
  const webhookSecret = env.RAZORPAYX_WEBHOOK_SECRET;
  if (!keyId || !keySecret || !accountNumber || !webhookSecret) return null;
  return { keyId, keySecret, accountNumber, webhookSecret };
}

export interface RazorpayXPayoutResult {
  providerPayoutId: string;
  status: string;
}

/** Razorpay's payout status as the matching webhook event name, so one code path applies both. */
const STATUS_TO_EVENT: Record<string, string> = {
  processed: "payout.processed",
  reversed: "payout.reversed",
  rejected: "payout.rejected",
  failed: "payout.failed",
  cancelled: "payout.cancelled",
};

export class RazorpayXClient {
  constructor(
    private readonly config: RazorpayXConfig,
    private readonly doFetch: FetchLike = (url, init) => fetch(url, init) as unknown as ReturnType<FetchLike>,
  ) {}

  private async call<T>(path: string, body: Record<string, unknown> | null, idempotencyKey?: string): Promise<T> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: `Basic ${Buffer.from(`${this.config.keyId}:${this.config.keySecret}`).toString("base64")}`,
    };
    if (idempotencyKey) headers["X-Payout-Idempotency"] = idempotencyKey;
    let response;
    try {
      response = await this.doFetch(`${BASE_URL}${path}`, body === null ? { method: "GET", headers } : { method: "POST", headers, body: JSON.stringify(body) });
    } catch {
      // The request may or may not have reached Razorpay.
      throw new RazorpayXError("Could not reach Razorpay.", false);
    }
    const payload = (await response.json().catch(() => ({}))) as { error?: { description?: string } } & Record<string, unknown>;
    if (!response.ok) {
      const message = payload?.error?.description || `Razorpay refused the request (${response.status}).`;
      throw new RazorpayXError(message, response.status >= 400 && response.status < 500 && !NOT_A_REFUSAL.has(response.status), response.status);
    }
    return payload as T;
  }

  async createContact(params: { name: string; referenceId: string }): Promise<string> {
    const contact = await this.call<{ id: string }>("/contacts", { name: params.name, type: "vendor", reference_id: params.referenceId });
    return contact.id;
  }

  async createFundAccount(params: { contactId: string; name: string; ifsc: string; accountNumber: string }): Promise<string> {
    const fund = await this.call<{ id: string }>("/fund_accounts", {
      contact_id: params.contactId,
      account_type: "bank_account",
      bank_account: { name: params.name, ifsc: params.ifsc, account_number: params.accountNumber },
    });
    return fund.id;
  }

  /** Asks Razorpay where a payout stands, for when its webhook never arrived. Read only. */
  async fetchPayout(providerPayoutId: string): Promise<RazorpayXPayoutEvent> {
    const entity = await this.call<Record<string, unknown>>(`/payouts/${encodeURIComponent(providerPayoutId)}`, null);
    const status = typeof entity.status === "string" ? entity.status : "";
    return {
      eventType: STATUS_TO_EVENT[status] ?? `payout.${status || "unknown"}`,
      providerPayoutId: typeof entity.id === "string" ? entity.id : providerPayoutId,
      referenceId: typeof entity.reference_id === "string" ? entity.reference_id : null,
      status,
      utr: typeof entity.utr === "string" && entity.utr ? entity.utr : null,
      failureReason: typeof entity.status_details === "object" && entity.status_details && typeof (entity.status_details as { description?: unknown }).description === "string" ? (entity.status_details as { description: string }).description : null,
    };
  }

  /** `idempotencyKey` (4 to 36 letters, digits, hyphens, underscores or spaces) makes an identical repeated call return the same payout instead of paying twice. */
  async createPayout(params: { fundAccountId: string; amountRupees: number; referenceId: string; narration: string; idempotencyKey: string }): Promise<RazorpayXPayoutResult> {
    const payout = await this.call<{ id: string; status: string }>(
      "/payouts",
      {
        account_number: this.config.accountNumber,
        fund_account_id: params.fundAccountId,
        amount: Math.round(params.amountRupees * 100),
        currency: "INR",
        mode: params.amountRupees > IMPS_LIMIT_RUPEES ? "NEFT" : "IMPS",
        purpose: "payout",
        queue_if_low_balance: false,
        reference_id: params.referenceId,
        narration: params.narration.slice(0, 30),
      },
      params.idempotencyKey,
    );
    return { providerPayoutId: payout.id, status: payout.status };
  }
}

export function verifyRazorpayXWebhook(rawBody: Buffer, signatureHeader: string | undefined, secret: string): boolean {
  if (!signatureHeader || !/^[a-f0-9]{64}$/i.test(signatureHeader)) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(signatureHeader, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export interface RazorpayXPayoutEvent {
  eventType: string;
  providerPayoutId: string;
  referenceId: string | null;
  status: string;
  utr: string | null;
  failureReason: string | null;
}

/** Reads a payout.* webhook body; returns null for anything that is not a payout event. */
export function parseRazorpayXPayoutEvent(rawBody: Buffer): RazorpayXPayoutEvent | null {
  const body = JSON.parse(rawBody.toString("utf8")) as { event?: string; payload?: { payout?: { entity?: Record<string, unknown> } } };
  const entity = body.payload?.payout?.entity;
  if (typeof body.event !== "string" || !body.event.startsWith("payout.") || !entity || typeof entity.id !== "string") return null;
  return {
    eventType: body.event,
    providerPayoutId: entity.id,
    referenceId: typeof entity.reference_id === "string" ? entity.reference_id : null,
    status: typeof entity.status === "string" ? entity.status : "",
    utr: typeof entity.utr === "string" && entity.utr ? entity.utr : null,
    failureReason: typeof entity.failure_reason === "string" ? entity.failure_reason : typeof entity.status_details === "object" && entity.status_details && typeof (entity.status_details as { description?: unknown }).description === "string" ? ((entity.status_details as { description: string }).description) : null,
  };
}
