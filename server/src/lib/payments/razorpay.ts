import crypto from "crypto";
import Razorpay from "razorpay";
import type { PaymentProvider, CreateOrderParams, CreateOrderResult, VerifyCheckoutParams, WebhookEvent, RefundResult, ProviderPaymentLookup } from "./types";

export interface RazorpayCredentials {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
}

/**
 * Real Razorpay integration. With no argument it uses the platform's own
 * account from the environment; an organizer's connected account passes its
 * own (decrypted) credentials, so money goes straight to that organizer.
 */
export class RazorpayProvider implements PaymentProvider {
  readonly name = "razorpay";
  private readonly keyId: string | undefined;
  private readonly keySecret: string | undefined;
  private readonly webhookSecret: string | undefined;
  private client: Razorpay | null = null;

  constructor(credentials?: RazorpayCredentials) {
    this.keyId = credentials ? credentials.keyId : process.env.RAZORPAY_KEY_ID;
    this.keySecret = credentials ? credentials.keySecret : process.env.RAZORPAY_KEY_SECRET;
    this.webhookSecret = credentials ? credentials.webhookSecret : process.env.RAZORPAY_WEBHOOK_SECRET;
    if (this.keyId && this.keySecret) {
      this.client = new Razorpay({ key_id: this.keyId, key_secret: this.keySecret });
    }
  }

  get isConfigured(): boolean { return !!(this.keyId && this.keySecret && this.webhookSecret); }
  get publicKey(): string | null { return this.keyId ?? null; }

  /** Proves the key id + secret work by making one read-only API call. Never moves money. */
  async checkCredentials(): Promise<boolean> {
    if (!this.client) return false;
    try {
      await this.client.orders.all({ count: 1 });
      return true;
    } catch {
      return false;
    }
  }

  async createOrder({ amount, currency, receipt, notes }: CreateOrderParams): Promise<CreateOrderResult> {
    if (!this.client) throw new Error("Razorpay is not configured");
    if (!Number.isFinite(amount) || amount <= 0) throw new Error("Invalid payment amount");
    if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Invalid payment currency");
    const order = await this.client.orders.create({ amount: Math.round(amount * 100), currency, receipt, notes });
    return { providerOrderId: order.id, raw: order };
  }

  verifyCheckoutSignature({ providerOrderId, providerPaymentId, signature }: VerifyCheckoutParams): boolean {
    if (!this.keySecret || !providerOrderId || !providerPaymentId || !/^[a-f0-9]{64}$/i.test(signature)) return false;
    const expected = crypto.createHmac("sha256", this.keySecret).update(`${providerOrderId}|${providerPaymentId}`).digest("hex");
    return timingSafeEqualHex(expected, signature);
  }

  verifyWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined): boolean {
    if (!this.webhookSecret || !signatureHeader || !/^[a-f0-9]{64}$/i.test(signatureHeader)) return false;
    const expected = crypto.createHmac("sha256", this.webhookSecret).update(rawBody).digest("hex");
    return timingSafeEqualHex(expected, signatureHeader);
  }

  parseWebhookEvent(rawBody: Buffer, providerEventId?: string): WebhookEvent {
    const body = JSON.parse(rawBody.toString("utf8"));
    const eventType = body.event as string;
    const paymentEntity = body.payload?.payment?.entity;
    const refundEntity = body.payload?.refund?.entity;
    const disputeEntity = body.payload?.dispute?.entity;
    const outcome = eventType === "payment.captured" ? "paid" : eventType === "payment.failed" ? "failed" : eventType === "refund.processed" ? "refunded" : undefined;
    const refundAmount = typeof refundEntity?.amount === "number" ? refundEntity.amount / 100 : undefined;
    return {
      providerEventId: providerEventId?.trim() || (paymentEntity?.id ? `${eventType}:${paymentEntity.id}` : refundEntity?.id ? `${eventType}:${refundEntity.id}` : `${eventType}:${Buffer.from(rawBody).toString("base64url")}`),
      eventType,
      providerOrderId: paymentEntity?.order_id ?? refundEntity?.order_id,
      providerPaymentId: paymentEntity?.id ?? refundEntity?.payment_id ?? (typeof disputeEntity?.payment_id === "string" ? disputeEntity.payment_id : undefined),
      providerRefundId: refundEntity?.id,
      providerRefundReference: typeof refundEntity?.notes?.exhibitTixRefundId === "string" ? refundEntity.notes.exhibitTixRefundId : undefined,
      refundAmount,
      paymentAmount: typeof paymentEntity?.amount === "number" ? paymentEntity.amount / 100 : undefined,
      paymentCurrency: typeof paymentEntity?.currency === "string" ? paymentEntity.currency : undefined,
      outcome,
      failureReason: paymentEntity?.error_description ?? undefined,
      dispute: typeof eventType === "string" && eventType.startsWith("payment.dispute.") && typeof disputeEntity?.id === "string"
        ? {
            providerDisputeId: disputeEntity.id,
            status: eventType.slice("payment.dispute.".length),
            phase: typeof disputeEntity.phase === "string" ? disputeEntity.phase : undefined,
            amount: typeof disputeEntity.amount === "number" ? disputeEntity.amount / 100 : undefined,
            currency: typeof disputeEntity.currency === "string" ? disputeEntity.currency : undefined,
            reasonCode: typeof disputeEntity.reason_code === "string" ? disputeEntity.reason_code : undefined,
            respondBy: typeof disputeEntity.respond_by === "number" ? new Date(disputeEntity.respond_by * 1000) : undefined,
          }
        : undefined,
      raw: body,
    };
  }

  async fetchPayment(providerPaymentId: string): Promise<ProviderPaymentLookup> {
    if (!this.client) throw new Error("Razorpay is not configured");
    const normalizedId = providerPaymentId.trim();
    if (!normalizedId) throw new Error("Missing provider payment id");
    const payment = await this.client.payments.fetch(normalizedId);
    return {
      providerPaymentId: payment.id,
      providerOrderId: payment.order_id ?? null,
      status: payment.status,
      amount: Number(payment.amount) / 100,
      currency: payment.currency,
      raw: payment,
    };
  }

  async fetchOrderPayments(providerOrderId: string): Promise<ProviderPaymentLookup[]> {
    if (!this.client) throw new Error("Razorpay is not configured");
    const normalizedId = providerOrderId.trim();
    if (!normalizedId) throw new Error("Missing provider order id");
    const result = await this.client.orders.fetchPayments(normalizedId);
    return (result.items ?? []).map((payment) => ({
      providerPaymentId: payment.id,
      providerOrderId: payment.order_id ?? normalizedId,
      status: payment.status,
      amount: Number(payment.amount) / 100,
      currency: payment.currency,
      raw: payment,
    }));
  }

  async findRefund(providerRefundId: string) {
    if (!this.client) throw new Error("Razorpay is not configured");
    const normalizedId = providerRefundId.trim();
    if (!normalizedId) throw new Error("Missing provider refund id");
    const refund = await this.client.refunds.fetch(normalizedId);
    return { providerRefundId: refund.id, status: refund.status, raw: refund };
  }

  async findOrdersByReceipt(receipt: string) {
    if (!this.client) throw new Error("Razorpay is not configured");
    const normalizedReceipt = receipt.trim();
    if (!normalizedReceipt) throw new Error("Missing receipt");
    const result = await this.client.orders.all({ receipt: normalizedReceipt });
    return (result.items ?? []).map((order) => ({
      providerOrderId: order.id,
      status: order.status,
      raw: order,
    }));
  }

  async refund(providerPaymentId: string, amount: number, notes?: Record<string, string>): Promise<RefundResult> {
    if (!this.client) throw new Error("Razorpay is not configured");
    if (!providerPaymentId.trim()) throw new Error("Missing provider payment id");
    if (!Number.isFinite(amount) || amount <= 0) throw new Error("Invalid refund amount");
    const refund = await this.client.payments.refund(providerPaymentId, { amount: Math.round(amount * 100), notes });
    const status = refund.status === "processed" ? "processed" : refund.status === "failed" ? "failed" : "pending";
    return { providerRefundId: refund.id, status, raw: refund };
  }
}

function timingSafeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "hex");
  const bufB = Buffer.from(b, "hex");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
