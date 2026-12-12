import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, getActiveExhibitorBusinessId } from "@/lib/apiClient";
import type { Exhibition, Stall, StallBooking } from "@/types/exhibitor";
import type { Payment, PaymentOrder } from "@/hooks/usePayments";
import type { PublicFloorPlan } from "@/hooks/usePublicExhibitions";

export type ParticipationStatus =
  | "applied"
  | "approved"
  | "rejected"
  | "stall_pending"
  | "stall_reserved"
  | "payment_pending"
  | "confirmed"
  | "cancelled";

export interface Participation {
  id: string;
  exhibitionId: string;
  exhibitorBusinessId: string;
  status: ParticipationStatus;
  /** While stall_reserved: when the unpaid hold lapses and the stall is released (server clock). */
  holdExpiresAt?: string | null;
  boothNumber: string | null;
  /** The organizer's note from reviewing the application, e.g. why it was not approved. */
  reviewNote?: string | null;
  invitedAt: string;
  confirmedAt: string | null;
  createdAt: string;
  updatedAt: string;
  exhibition?: Exhibition;
  stalls?: Stall[];
  /** Free stalls the organizer is currently holding for this participation. */
  heldStalls?: HeldStall[];
}

export interface HeldStall {
  id: string;
  code: string | null;
  stallType: Stall["stallType"];
  size: string | null;
  price: string | number;
  heldUntil: string | null;
  holdNote: string | null;
}

export interface ParticipationAddOn {
  id: string;
  name: string;
  description: string | null;
  price: string | number;
  maxQuantityPerBooking: number;
  availableFrom: string | null;
  availableUntil: string | null;
  sortOrder: number;
}

export function useParticipationAddOns(participationId: string | undefined, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ["participations", participationId, "add-ons"],
    queryFn: () => api
      .get<{ addOns: ParticipationAddOn[] }>(`/api/exhibitor/participations/${participationId}/add-ons`)
      .then((response) => response.addOns),
    // Disabled while the booking is being prepared: add-ons lock at that point and the server
    // stops serving them, so a refetch triggered by the invalidation would only 404.
    enabled: !!participationId && options.enabled !== false,
    retry: false,
  });
}

/** The caller's participations; with `businessId`, only that business's (the dashboard shows one business). */
export function useParticipations(options: { enabled?: boolean; businessId?: string } = {}) {
  const query = options.businessId ? `?businessId=${encodeURIComponent(options.businessId)}` : "";
  return useQuery({
    queryKey: options.businessId ? ["participations", "business", options.businessId] : ["participations"],
    queryFn: () => api.get<{ participations: Participation[] }>(`/api/exhibitor/participations${query}`).then((r) => r.participations),
    enabled: options.enabled ?? true,
  });
}

export function useApplyToExhibition() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (exhibitionId: string) => {
      const businessId = getActiveExhibitorBusinessId();
      return api
        .post<{ participation: Participation }>(
          "/api/exhibitor/participations",
          { exhibitionId },
          businessId ? { "X-Exhibitor-Business-Id": businessId } : undefined
        )
        .then((r) => r.participation);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["participations"] }),
  });
}

export function useCancelParticipation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.patch<{ participation: Participation }>(`/api/exhibitor/participations/${id}/cancel`).then((r) => r.participation),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["participations"] }),
  });
}

export function useSelectStall() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, stallId }: { id: string; stallId: string }) =>
      api.post<{ participation: Participation }>(`/api/exhibitor/participations/${id}/stall`, { stallId }).then((r) => r.participation),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["participations"] }),
  });
}

/**
 * The authenticated equivalent of `usePublicFloorPlan` (see
 * usePublicExhibitions.ts) — same response shape, but scoped to a
 * participation the caller's exhibitor business owns rather than to a
 * currently-public exhibition. Lets an approved exhibitor see (and select
 * from) the published floor plan even for an exhibition that isn't publicly
 * live yet. A published plan is optional, so a 404 is an expected "no map
 * yet" outcome, not an error — translated to `null` exactly like the public
 * hook, with retries disabled for the same reason.
 */
export function useParticipationFloorPlan(participationId: string | undefined) {
  return useQuery({
    queryKey: ["participations", participationId, "floor-plan"],
    queryFn: async () => {
      try {
        const res = await api.get<{ floorPlan: PublicFloorPlan }>(
          `/api/exhibitor/participations/${participationId}/floor-plan`
        );
        return res.floorPlan;
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },
    enabled: !!participationId,
    retry: false,
  });
}

/** Every hall's published plan for a participation (see useParticipationFloorPlan for the single-plan form). */
export function useParticipationFloorPlans(participationId: string | undefined) {
  return useQuery({
    queryKey: ["participations", participationId, "floor-plans"],
    queryFn: () =>
      api
        .get<{ floorPlans: PublicFloorPlan[] }>(`/api/exhibitor/participations/${participationId}/floor-plans`)
        .then((r) => r.floorPlans),
    enabled: !!participationId,
    retry: false,
  });
}

export interface WaitlistEntry {
  stallId: string;
  /** "offered" = the stall is yours to reserve for 24 hours. */
  status: "waiting" | "offered";
  /** 1 = next in line. */
  position: number;
}

/** The stalls this participation is queued for. */
export function useParticipationWaitlist(participationId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ["participations", participationId, "waitlist"],
    queryFn: () => api.get<{ waitlist: WaitlistEntry[] }>(`/api/exhibitor/participations/${participationId}/waitlist`).then((r) => r.waitlist),
    enabled: !!participationId && enabled,
    retry: false,
  });
}

function refreshWaitlistViews(queryClient: ReturnType<typeof useQueryClient>, participationId: string) {
  queryClient.invalidateQueries({ queryKey: ["participations", participationId, "waitlist"] });
  queryClient.invalidateQueries({ queryKey: ["participations", participationId, "floor-plans"] });
}

export function useJoinWaitlist(participationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (stallId: string) =>
      api.post<{ joined: true; position: number }>(`/api/exhibitor/participations/${participationId}/waitlist`, { stallId }),
    onSettled: () => refreshWaitlistViews(queryClient, participationId),
  });
}

export function useLeaveWaitlist(participationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (stallId: string) => api.delete(`/api/exhibitor/participations/${participationId}/waitlist/${stallId}`),
    onSettled: () => refreshWaitlistViews(queryClient, participationId),
  });
}

export function useInitiatePayment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, addOns, promoCode }: { id: string; addOns: Array<{ addOnId: string; quantity: number }>; promoCode?: string }) =>
      // The server reuses any existing pending/paid booking and only applies
      // the submitted selection (and promo code) when creating a new payment attempt.
      api.post<{ booking: StallBooking; payment: Payment; order: PaymentOrder | null; alreadyPaid?: boolean }>(
        `/api/exhibitor/participations/${id}/payment`,
        promoCode ? { addOns, promoCode } : { addOns }
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["participations"] }),
  });
}

export interface ExhibitorStallFinancialSummary {
  currency: "INR";
  grossPaid: number;
  refundedAmount: number;
  netSpend: number;
  pendingAmount: number;
  paidBookingCount: number;
  pendingBookingCount: number;
  failedBookingCount: number;
  refundedBookingCount: number;
}

export interface ExhibitorStallPayments {
  bookings: StallBooking[];
  summary: ExhibitorStallFinancialSummary;
}

/** All stall payments and authoritative payment-state totals for the caller's exhibitor businesses. */
export function useMyStallPayments(options: { enabled?: boolean; businessId?: string } = {}) {
  const query = options.businessId ? `?businessId=${encodeURIComponent(options.businessId)}` : "";
  return useQuery({
    queryKey: ["participations", "payments", "mine", options.businessId ?? "all"],
    queryFn: () => api.get<ExhibitorStallPayments>(`/api/exhibitor/participations/payments${query}`),
    enabled: options.enabled ?? true,
  });
}

export function usePaymentHistory(participationId: string | undefined, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ["participations", participationId, "payments"],
    queryFn: () =>
      api.get<{ bookings: StallBooking[] }>(`/api/exhibitor/participations/${participationId}/payments`).then((r) => r.bookings),
    enabled: !!participationId && (options.enabled ?? true),
  });
}
