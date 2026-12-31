import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { Exhibition, Stall, TicketType } from "@/types/exhibitor";
import type { ExhibitionListParams, ExhibitionListResponse } from "@/lib/exhibitionList";

export interface CreateExhibitionInput {
  name: string;
  category?: string;
  description?: string;
  venue?: string;
  /** A venue from the organizer's Venues screen; the server checks it belongs to them. */
  venueId?: string;
  city?: string;
  latitude?: number | null;
  longitude?: number | null;
  startDate?: string;
  endDate?: string;
  status?: "draft" | "live" | "paused" | "completed";
  visibility?: "public" | "private";
  refundPolicy?: string;
  terms?: string;
  /** Address from POST /api/events/cover, or a link; "" removes it on update. */
  coverImageUrl?: string;
  /** Search and sharing details; stored on the paired Event. */
  seoTitle?: string;
  seoDescription?: string;
  seoImageUrl?: string;
  ticketTypes?: Array<{ name: string; price: number; quantity: number; taxPercent?: number; visible?: boolean }>;
  stalls?: Array<{ code?: string; stallType?: string; size?: string; price: number }>;
  /** Only when creating: hall names and questions, saved together with the exhibition. */
  halls?: string[];
  faqs?: Array<{ question: string; answer: string }>;
}

export function useExhibitions(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ["exhibitions"],
    queryFn: () => api.get<{ exhibitions: Exhibition[] }>("/api/exhibitions").then((r) => r.exhibitions),
    enabled: options.enabled ?? true,
  });
}

/** One page of the organizer's Exhibitions list, with what each exhibition has sold. */
export function useExhibitionList(params: ExhibitionListParams) {
  return useQuery({
    queryKey: ["exhibitions", "overview", params],
    queryFn: () => {
      const query = new URLSearchParams({ view: params.view, sort: params.sort, page: String(params.page), limit: String(params.limit) });
      if (params.search) query.set("search", params.search);
      return api.get<ExhibitionListResponse>(`/api/exhibitions/overview?${query}`);
    },
    placeholderData: (previous) => previous,
  });
}

/** Hides the exhibition from the list and from visitors; bookings, orders and payments are kept. */
export function useArchiveExhibition() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post(`/api/exhibitions/${id}/archive`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["exhibitions"] });
      queryClient.invalidateQueries({ queryKey: ["events"] });
    },
  });
}

export function useRestoreExhibition() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post(`/api/exhibitions/${id}/restore`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["exhibitions"] });
      queryClient.invalidateQueries({ queryKey: ["events"] });
    },
  });
}

/**
 * One exhibition's stalls, with expired reservations released and sorted by code
 * (GET /api/exhibitions/:id/stalls). Every stall mutation invalidates ["exhibitions"], which covers this key.
 */
export function useExhibitionStalls(exhibitionId: string | undefined) {
  return useQuery({
    queryKey: ["exhibitions", exhibitionId, "stalls"],
    queryFn: () => api.get<{ stalls: Stall[] }>(`/api/exhibitions/${exhibitionId}/stalls`).then((r) => r.stalls),
    enabled: !!exhibitionId,
  });
}

export function useExhibition(id: string | undefined) {
  return useQuery({
    queryKey: ["exhibitions", id],
    queryFn: () => api.get<{ exhibition: Exhibition }>(`/api/exhibitions/${id}`).then((r) => r.exhibition),
    enabled: !!id,
  });
}

export function useCreateExhibition() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateExhibitionInput) =>
      api.post<{ exhibition: Exhibition }>("/api/exhibitions", data).then((r) => r.exhibition),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["exhibitions"] }),
  });
}

export function useUpdateExhibition() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string } & Partial<CreateExhibitionInput>) =>
      api.put<{ exhibition: Exhibition }>(`/api/exhibitions/${id}`, data).then((r) => r.exhibition),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["exhibitions"] });
      queryClient.invalidateQueries({ queryKey: ["exhibitions", variables.id] });
      // The linked event mirrors these fields, so its pages must reload too.
      queryClient.invalidateQueries({ queryKey: ["event"] });
      queryClient.invalidateQueries({ queryKey: ["events"] });
    },
  });
}

export function useDeleteExhibition() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/exhibitions/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["exhibitions"] }),
  });
}

export function useDuplicateExhibition() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<{ exhibition: Exhibition }>(`/api/exhibitions/${id}/duplicate`).then((r) => r.exhibition),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["exhibitions"] }),
  });
}

export function useUploadFloorPlan(exhibitionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => {
      const formData = new FormData();
      formData.append("floorPlan", file);
      return api.post<{ exhibition: Exhibition }>(`/api/exhibitions/${exhibitionId}/floor-plan`, formData).then((r) => r.exhibition);
    },
    onSuccess: (_d, _f) => queryClient.invalidateQueries({ queryKey: ["exhibitions", exhibitionId] }),
  });
}

// -------- Ticket types --------

export function useCreateTicketType(exhibitionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { name: string; price: number; quantity: number; taxPercent?: number; visible?: boolean; allDays?: boolean; description?: string | null; saleStartsAt?: string | null; saleEndsAt?: string | null }) =>
      api.post<{ ticket: TicketType }>(`/api/exhibitions/${exhibitionId}/tickets`, data).then((r) => r.ticket),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["exhibitions"] });
      queryClient.invalidateQueries({ queryKey: ["exhibitions", exhibitionId] });
      queryClient.invalidateQueries({ queryKey: ["organizer-ticket-types"] });
    },
  });
}

export function useUpdateTicketType(exhibitionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string } & Partial<{ name: string; price: number; quantity: number; taxPercent: number; visible: boolean; allDays: boolean; description: string | null; saleStartsAt: string | null; saleEndsAt: string | null }>) =>
      api.put<{ ticket: TicketType }>(`/api/exhibitions/${exhibitionId}/tickets/${id}`, data).then((r) => r.ticket),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["exhibitions"] });
      queryClient.invalidateQueries({ queryKey: ["exhibitions", exhibitionId] });
      queryClient.invalidateQueries({ queryKey: ["organizer-ticket-types"] });
    },
  });
}

export function useDeleteTicketType(exhibitionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/exhibitions/${exhibitionId}/tickets/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["exhibitions"] });
      queryClient.invalidateQueries({ queryKey: ["exhibitions", exhibitionId] });
      queryClient.invalidateQueries({ queryKey: ["organizer-ticket-types"] });
    },
  });
}

// -------- Stalls --------

export function useCreateStall(exhibitionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { quantity?: number; code?: string; stallType?: string; size?: string; zone?: string | null; features?: string[]; note?: string | null; price: number; posX?: number; posY?: number; width?: number; height?: number }) =>
      api.post<{ stall: Stall }>(`/api/exhibitions/${exhibitionId}/stalls`, data).then((r) => r.stall),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["exhibitions"] });
      queryClient.invalidateQueries({ queryKey: ["exhibitions", exhibitionId] });
    },
  });
}

export function useUpdateStall(exhibitionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string } & Record<string, unknown>) =>
      api.put<{ stall: Stall }>(`/api/exhibitions/${exhibitionId}/stalls/${id}`, data).then((r) => r.stall),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["exhibitions"] });
      queryClient.invalidateQueries({ queryKey: ["exhibitions", exhibitionId] });
    },
  });
}

export interface BulkStallSkip {
  id: string;
  code: string | null;
  reason: string;
}

export interface BulkStallChange {
  set?: { price?: number; stallType?: string; size?: string | null; zone?: string | null };
  /** Raise (positive) or lower (negative) each stall's own price by this percentage. */
  adjustPricePercent?: number;
}

/** Changes many stalls of one exhibition at once; stalls that cannot take the change come back in `skipped`. */
export function useBulkUpdateStalls(exhibitionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { stallIds: string[] } & BulkStallChange) =>
      api.patch<{ updated: number; skipped: BulkStallSkip[] }>(`/api/exhibitions/${exhibitionId}/stalls/bulk`, data),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["exhibitions"] });
      queryClient.invalidateQueries({ queryKey: ["exhibitions", exhibitionId] });
    },
  });
}

/** Deletes stalls that were never booked; booked, held or published ones are kept and listed in `skipped`. */
export function useBulkDeleteStalls(exhibitionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (stallIds: string[]) =>
      api.post<{ deleted: number; skipped: BulkStallSkip[] }>(`/api/exhibitions/${exhibitionId}/stalls/bulk-delete`, { stallIds }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["exhibitions"] });
      queryClient.invalidateQueries({ queryKey: ["exhibitions", exhibitionId] });
      queryClient.invalidateQueries({ queryKey: ["floor-plan-layouts", exhibitionId] });
    },
  });
}

/** Keeps a free stall for one approved exhibitor, optionally until a date (YYYY-MM-DD). */
export function useHoldStall(exhibitionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ stallId, ...data }: { stallId: string; participationId: string; heldUntil?: string | null; note?: string | null }) =>
      api.put<{ held: true; heldForName: string; heldUntil: string | null }>(`/api/exhibitions/${exhibitionId}/stalls/${stallId}/hold`, data),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["exhibitions"] });
      queryClient.invalidateQueries({ queryKey: ["exhibitions", exhibitionId] });
    },
  });
}

export function useReleaseStallHold(exhibitionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (stallId: string) => api.delete(`/api/exhibitions/${exhibitionId}/stalls/${stallId}/hold`),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["exhibitions"] });
      queryClient.invalidateQueries({ queryKey: ["exhibitions", exhibitionId] });
    },
  });
}

export function useDeleteStall(exhibitionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/exhibitions/${exhibitionId}/stalls/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["exhibitions"] });
      queryClient.invalidateQueries({ queryKey: ["exhibitions", exhibitionId] });
    },
  });
}
