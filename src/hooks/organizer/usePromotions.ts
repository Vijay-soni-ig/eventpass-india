import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { Payment, PaymentOrder } from "@/hooks/usePayments";

export type BannerStatus = "PENDING" | "AWAITING_PAYMENT" | "APPROVED" | "REJECTED" | "PAUSED" | "WITHDRAWN" | "EXPIRED" | "REFUNDED";

export interface PromotionBanner {
  id: string;
  eventId: string;
  imageUrl: string;
  altText: string | null;
  status: BannerStatus;
  startsAt: string;
  endsAt: string;
  requestNote: string | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
  /** Slider position 1 to 5; null on banners made before positions were sold. */
  slot: number | null;
  /** The one city it shows in; null means all of India. */
  targetCity: string | null;
  days: number | null;
  ratePerDay: number | null;
  /** The price fixed when the request was made. */
  amount: number;
  currency: string;
  complimentary: boolean;
  payBy: string | null;
  paidAt: string | null;
  refundedAt: string | null;
  /** Whether this person may pay for it (the organizer's owner). */
  canPay: boolean;
  /** Clicks from the homepage (each visitor counted once per half hour). */
  clickCount?: number;
  event: { id: string; title: string };
}

export interface PromotableEvent {
  id: string;
  title: string;
  startDate: string | null;
  endDate: string | null;
}

export interface SlotRate {
  slot: number;
  perDayAllIndia: number;
  perDayCity: number;
}

export interface SlotAvailability {
  slot: number;
  ratePerDay: number;
  days: number;
  amount: number;
  available: boolean;
  takenUntil: string | null;
}

export interface BannerRates {
  rates: SlotRate[];
  minLeadDays: number;
  paymentWindowHours: number;
  /** For the dates and audience asked about; null when no valid dates were given. */
  slots: SlotAvailability[] | null;
}

const KEY = ["organizer-promotions"] as const;

/** The organizer's homepage banner requests and their outcome. */
export function usePromotions() {
  return useQuery({ queryKey: KEY, queryFn: () => api.get<{ banners: PromotionBanner[]; canPay: boolean }>("/api/organizer/promotions") });
}

/** Events that are public and still on, so a banner can be requested for them. */
export function usePromotableEvents(enabled = true) {
  return useQuery({
    queryKey: [...KEY, "eligible-events"],
    queryFn: () => api.get<{ events: PromotableEvent[] }>("/api/organizer/promotions/eligible-events").then((r) => r.events),
    enabled,
  });
}

/** The rate card; with dates, what each position costs for them and whether it is free for that audience. */
export function useBannerRates(params: { startsOn: string; endsOn: string; city: string }, enabled = true) {
  const { startsOn, endsOn, city } = params;
  const datesGiven = Boolean(startsOn && endsOn && endsOn >= startsOn);
  return useQuery({
    queryKey: [...KEY, "rates", datesGiven ? startsOn : "", datesGiven ? endsOn : "", city],
    queryFn: () => {
      const query = new URLSearchParams();
      if (datesGiven) {
        query.set("startsOn", startsOn);
        query.set("endsOn", endsOn);
        if (city) query.set("city", city);
      }
      return api.get<BannerRates>(`/api/organizer/promotions/rates${query.size ? `?${query}` : ""}`);
    },
    enabled,
    staleTime: 10_000,
  });
}

export interface RequestBannerInput {
  eventId: string;
  /** YYYY-MM-DD */
  startsOn: string;
  endsOn: string;
  /** Slider position, 1 to 5. */
  slot: number;
  /** Empty for all of India. */
  city?: string;
  image: File;
  note?: string;
  altText?: string;
}

export function useRequestBanner() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ image, note, altText, slot, city, ...fields }: RequestBannerInput) => {
      const form = new FormData();
      for (const [key, value] of Object.entries(fields)) form.set(key, value);
      form.set("slot", String(slot));
      if (city?.trim()) form.set("city", city.trim());
      if (note?.trim()) form.set("note", note.trim());
      if (altText?.trim()) form.set("altText", altText.trim());
      form.set("image", image);
      return api.post<{ banner: PromotionBanner }>("/api/organizer/promotions", form).then((r) => r.banner);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

export interface BannerCheckout {
  payment: Payment;
  order: PaymentOrder;
}

/** Opens the gateway order for an approved banner. The amount is the one quoted; the server decides it. */
export function usePayBanner() {
  return useMutation({
    mutationFn: (id: string) => api.post<BannerCheckout>(`/api/organizer/promotions/${id}/pay`, {}),
  });
}

export interface WithdrawResult {
  /** "requested": the whole fee is on its way back; "none": it had started; "pending_review": our team will finish the refund. */
  refund?: "requested" | "none" | "pending_review";
  message?: string;
}

export function useWithdrawBanner() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<WithdrawResult | undefined>(`/api/organizer/promotions/${id}`),
    onSettled: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

export function refreshPromotions(queryClient: ReturnType<typeof useQueryClient>) {
  return queryClient.invalidateQueries({ queryKey: KEY });
}
