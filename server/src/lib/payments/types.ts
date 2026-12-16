// Provider-agnostic contract every payment gateway integration implements.
// Nothing outside this folder (routes, paymentService) ever talks to a
// gateway SDK directly.

export interface CreateOrderParams {
  amount: number;
  currency: string;
  receipt: string;
  notes?: Record<string, string>;
}

export interface CreateOrderResult {
  providerOrderId: string;
  raw: unknown;
}

export interface ProviderRefundLookup {
  providerRefundId: string;
  status: string;
  raw: unknown;
}

export interface ProviderOrderLookup {
  providerOrderId: string;
  status?: string;
  raw: unknown;
}

export interface VerifyCheckoutParams {
  providerOrderId: string;
  providerPaymentId: string;
  signature: string;
}

export interface ProviderPaymentLookup {
  providerPaymentId: string;
  providerOrderId: string | null;
  status: string;
  amount: number;
  currency: string;
  raw: unknown;
}

export interface WebhookEvent {
  providerEventId: string;
  eventType: string;
  providerOrderId?: string;
  providerPaymentId?: string;
  providerRefundId?: string;
  /** Local Refund.id carried in provider refund notes to recover early webhooks. */
  providerRefundReference?: string;
  refundAmount?: number;
  paymentAmount?: number;
  paymentCurrency?: string;
  outcome?: "paid" | "failed" | "refunded";
  failureReason?: string;
  /** Set for card-dispute (chargeback) events; the money is contested, not moved by us. */
  dispute?: ProviderDispute;
  raw: unknown;
}

export interface ProviderDispute {
  providerDisputeId: string;
  /** Provider's own phase/status wording, normalised by lib/paymentDisputes.ts. */
  status: string;
  phase?: string;
  amount?: number;
  currency?: string;
  reasonCode?: string;
  respondBy?: Date;
}

export interface RefundResult {
  providerRefundId: string;
  status: "processed" | "pending" | "failed";
  raw: unknown;
}

export interface PaymentProvider {
  readonly name: string;
  readonly isConfigured: boolean;
  readonly publicKey: string | null;
  createOrder(params: CreateOrderParams): Promise<CreateOrderResult>;
  findOrdersByReceipt(receipt: string): Promise<ProviderOrderLookup[]>;
  findRefund(providerRefundId: string): Promise<ProviderRefundLookup>;
  fetchPayment(providerPaymentId: string): Promise<ProviderPaymentLookup>;
  /** Every payment attempt the provider holds for one of its orders (read only; used to spot money we were not told about). */
  fetchOrderPayments(providerOrderId: string): Promise<ProviderPaymentLookup[]>;
  verifyCheckoutSignature(params: VerifyCheckoutParams): boolean;
  verifyWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined): boolean;
  parseWebhookEvent(rawBody: Buffer, providerEventId?: string): WebhookEvent;
  refund(providerPaymentId: string, amount: number, notes?: Record<string, string>): Promise<RefundResult>;
}
