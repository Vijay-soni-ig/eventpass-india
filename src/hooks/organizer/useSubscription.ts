import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

export interface SubscriptionPlan {
  id: string;
  code: string;
  name: string;
  price: string | number;
  currency: string;
  eventLimit: number | null;
  visitorLimit: number | null;
  exhibitorLimit: number | null;
  stallLimit: number | null;
  teamMemberLimit: number | null;
}

export interface OrganizerSubscription {
  id: string;
  status: "trialing" | "active" | "cancelled" | "expired" | "inactive";
  plan: SubscriptionPlan;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
}

export interface EntitlementUsage {
  resource: "exhibition" | "exhibitor" | "visitor" | "stall" | "team_member";
  currentUsage: number;
  limit: number | null;
}

export interface OrganizerSubscriptionEntry {
  organizer: { id: string; name: string };
  subscription: OrganizerSubscription | null;
  usage: EntitlementUsage[];
  trialConsumed: boolean;
}

/**
 * The caller's own subscription(s) + live plan-limit usage — read-only,
 * informational (Phase 20C's own principle: the backend write-time checks
 * in entitlementService.ts are what actually enforce anything; this is
 * only ever used to show a usage indicator / upgrade nudge in the UI).
 */
export function useOrganizerSubscriptions(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ["organizer-subscription-entitlement"],
    queryFn: () => api.get<{ subscriptions: OrganizerSubscriptionEntry[] }>("/api/organizer/subscription").then((r) => r.subscriptions),
    // Defaults to true (unchanged behavior for real organizer callers like
    // PlanUsageCard). Callers that might run for a pure-exhibitor account
    // with zero organizer memberships (e.g. the shared Settings page) should
    // pass `enabled: false` in that case — the backend correctly 403s such a
    // request (same RBAC as every other organizer-scoped route), but there's
    // no reason to fire a request guaranteed to fail (Phase 21D).
    enabled: options.enabled ?? true,
  });
}

export type PlanOfferCode = "founding_first_growth_free" | "founding_half_price" | "launch_annual";

export interface PlanQuote {
  planId: string;
  code: "events_monthly" | "events_yearly" | "basic" | "starter" | "growth" | "growth_annual";
  name: string;
  billingInterval: string;
  listPrice: number;
  discountAmount: number;
  offerPrice: number;
  referralCreditAmount: number;
  amount: number;
  currency: string;
  offerCode: PlanOfferCode | null;
  claimsFoundingSlot: boolean;
  purchasable: boolean;
  blockedReason: string | null;
}

export interface FoundingStatus {
  isFoundingOrganizer: boolean;
  slotNumber: number | null;
  discountEndsAt: string | null;
  freeGrowthUsed: boolean;
  slotsLeft: number;
}

export interface PlanPurchaseRecord {
  id: string;
  planCode: string;
  planName: string;
  status: "pending" | "paid" | "failed" | "cancelled";
  listPrice: number;
  discountAmount: number;
  amount: number;
  currency: string;
  offerCode: PlanOfferCode | null;
  periodStart: string | null;
  periodEnd: string | null;
  paidAt: string | null;
  createdAt: string;
}

export interface ReferralSummary {
  code: string;
  rewardAmount: number;
  referredBy: string | null;
  canEnterCode: boolean;
  organizersReferred: number;
  creditsAvailable: number;
  creditsReserved: number;
  creditsRedeemed: number;
}

export interface PlanQuotesResponse {
  plans: PlanQuote[];
  founding: FoundingStatus;
  purchases: PlanPurchaseRecord[];
  referral: ReferralSummary;
  canPurchase: boolean;
}

/** Plans this organizer can buy, priced by the server (launch offers included). */
export function useOrganizerPlanQuotes(organizerId: string | undefined) {
  return useQuery({
    queryKey: ["organizer-plan-quotes", organizerId],
    queryFn: () => api.get<PlanQuotesResponse>(`/api/organizer/subscription/${organizerId}/plans`),
    enabled: Boolean(organizerId),
  });
}

export type AddOnKind = "ATTENDEES" | "STALLS" | "SEAT" | "ANNUAL_EVENT";

export interface AddOnOffer {
  kind: AddOnKind;
  packSize: number;
  unitPrice: number;
  /** Packs still allowed. Null for attendee packs (given per event) or no cap. */
  packsLeft: number | null;
  baseLimit: number | null;
  maxTotal: number | null;
}

export interface AddOnEventRoom {
  id: string;
  title: string;
  startDate: string;
  packsLeft: number | null;
}

export interface AddOnPurchaseRecord {
  id: string;
  kind: AddOnKind;
  packs: number;
  quantityAdded: number;
  amount: number;
  currency: string;
  status: "pending" | "paid" | "refunded" | "failed" | "cancelled";
  event: { id: string; title: string } | null;
  validUntil: string | null;
  paidAt: string | null;
  createdAt: string;
}

export interface AddOnQuoteResponse {
  planCode: string | null;
  planName: string | null;
  validUntil: string | null;
  offers: AddOnOffer[];
  events: AddOnEventRoom[];
  purchases: AddOnPurchaseRecord[];
  canPurchase: boolean;
  maxPacksPerPurchase: number;
}

/** Add-ons the organizer's current plan allows, priced and capped by the server. */
export function useOrganizerAddOns(organizerId: string | undefined) {
  return useQuery({
    queryKey: ["organizer-add-ons", organizerId],
    queryFn: () => api.get<AddOnQuoteResponse>(`/api/organizer/subscription/${organizerId}/add-ons`),
    enabled: Boolean(organizerId),
  });
}
