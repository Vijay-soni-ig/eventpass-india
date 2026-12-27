import { fetchAllPages } from "@/lib/fetchAllPages";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import type { AttendanceMode } from "@/lib/attendanceMode";

export type EventType = "EXHIBITION" | "CONFERENCE" | "WORKSHOP" | "SEMINAR" | "CONCERT" | "FESTIVAL" | "SPORTS" | "COMMUNITY" | "OTHER";
export type EventStatus = "DRAFT" | "PUBLISHED" | "PAUSED" | "COMPLETED" | "CANCELLED";
export type EventModule =
  | "EXHIBITION" | "REGISTRATION" | "TICKETING" | "EXHIBITORS" | "STALL_BOOKING"
  | "FLOOR_PLAN" | "CHECK_IN" | "LEADS" | "SPEAKERS" | "SESSIONS" | "SPONSORS"
  | "PARTNERS" | "VENDORS" | "VOLUNTEERS" | "SEATING" | "PARTICIPANTS" | "ANALYTICS";

/** Who pays the payment processing fee: "buyer" adds it at checkout as its own line. */
export type ProcessingFeePayer = "organizer" | "buyer";

export interface EventRecord {
  id: string; title: string;
  /** The organizer that owns it (organizer API only). */
  organizerId?: string; description?: string | null; eventType: EventType; status: EventStatus;
  visibility: "public" | "private"; startDate?: string | null; endDate?: string | null; startTime?: string | null; endTime?: string | null; timezone?: string | null;
  genreId?: string | null;
  languages?: { id: string; name: string }[];
  attendanceMode?: AttendanceMode;
  onlineJoinUrl?: string | null;
  formatId?: string | null;
  format?: { id: string; name: string } | null;
  venue?: string | null; venueId?: string | null; city?: string | null; latitude?: number | null; longitude?: number | null;
  coverImageUrl?: string | null; seoTitle?: string | null; seoDescription?: string | null; seoImageUrl?: string | null; refundPolicy?: string | null; refundCutoffHours?: number | null; ageLimit?: number | null; transitInfo?: string | null; parkingInfo?: string | null; terms?: string | null; archivedAt?: string | null;
  ticketProcessingFeePaidBy?: ProcessingFeePayer; stallProcessingFeePaidBy?: ProcessingFeePayer;
  category?: { id: string; name: string; slug: string } | null;
  exhibition?: { id: string } | null;
  moduleEnablements?: Array<{ id: string; moduleType: string; enabled: boolean; config?: unknown }>;
}
/** How attendees rated an event (private average) and how many comment reports wait for the platform team. */
export interface EventFeedbackSummary { count: number; average: number | null; openReports: number }
export interface EventListResponse { events: Array<EventRecord & { feedback?: EventFeedbackSummary | null }>; total: number; page: number; pageSize: number; }
export interface CreateEventInput {
  eventType: Exclude<EventType, "EXHIBITION">; title: string; description?: string; categoryId?: string; genreId?: string | null; languageIds?: string[]; attendanceMode?: AttendanceMode; onlineJoinUrl?: string | null; formatId?: string | null;
  status?: EventStatus; visibility?: "public" | "private"; startDate?: string; endDate?: string; startTime?: string | null; endTime?: string | null;
  timezone?: string; venue?: string; venueId?: string | null; city?: string; latitude?: number | null; longitude?: number | null;
  coverImageUrl?: string; seoTitle?: string; seoDescription?: string; seoImageUrl?: string; modules?: EventModule[];
}
export interface UpdateEventInput {
  title?: string; description?: string; category?: string; categoryId?: string | null; genreId?: string | null; languageIds?: string[]; attendanceMode?: AttendanceMode; onlineJoinUrl?: string | null; formatId?: string | null; status?: EventStatus;
  visibility?: "public" | "private"; startDate?: string | null; endDate?: string | null; startTime?: string | null; endTime?: string | null; timezone?: string;
  venue?: string; venueId?: string | null; city?: string; latitude?: number | null; longitude?: number | null;
  coverImageUrl?: string; seoTitle?: string; seoDescription?: string; seoImageUrl?: string; refundPolicy?: string; refundCutoffHours?: number | null; ageLimit?: number | null; transitInfo?: string | null; parkingInfo?: string | null; terms?: string; slug?: string | null;
  ticketProcessingFeePaidBy?: ProcessingFeePayer; stallProcessingFeePaidBy?: ProcessingFeePayer;
}

export function useEvents(params: Record<string, string | number | boolean | undefined> = {}, enabled = true) {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => { if (value !== undefined && value !== "") query.set(key, String(value)); });
  return useQuery({
    queryKey: ["events", params],
    queryFn: () => api.get<EventListResponse>("/api/events" + (query.toString() ? "?" + query.toString() : "")),
    enabled,
  });
}

/**
 * Every event matching `params`, for pickers: pages of 100 are loaded until all of them are in (up to 2,000), so an
 * organizer with more than 100 events can still choose an older one. Same result shape as useEvents.
 */
export function useAllEvents(params: Record<string, string | number | boolean | undefined> = {}) {
  return useQuery({
    queryKey: ["events", "all", params],
    queryFn: async (): Promise<EventListResponse> => {
      const { items, total } = await fetchAllPages<EventRecord>(async (page) => {
        const query = new URLSearchParams();
        Object.entries({ ...params, page, limit: 100 } as Record<string, string | number | boolean | undefined>).forEach(([key, value]) => { if (value !== undefined && value !== "") query.set(key, String(value)); });
        const result = await api.get<EventListResponse>("/api/events?" + query.toString());
        return { items: result.events, total: result.total };
      });
      return { events: items, total, page: 1, pageSize: items.length };
    },
  });
}

export function useEvent(id: string | undefined) {
  return useQuery({
    queryKey: ["event", id],
    queryFn: () => api.get<{ event: EventRecord }>("/api/events/" + id).then((r) => r.event),
    enabled: !!id,
  });
}

export interface EventSummary {
  tickets: { sold: number; active: number; used: number; cancelled: number; refunded: number };
  registrations: { confirmed: number; pending: number; cancelled: number };
  checkIns: number;
  paidOrders: number;
  /** Null when the member has no payment:view permission. */
  money: { grossPaid: number; refundedAmount: number; net: number } | null;
  exhibition: { confirmedStallBookings: number } | null;
}

export const eventSummaryQueryKey = (id: string | undefined) => ["event", id, "summary"] as const;
export const fetchEventSummary = (id: string) =>
  api.get<{ summary: EventSummary }>(`/api/events/${id}/summary`).then((r) => r.summary);

export function useEventSummary(id: string | undefined, enabled = true) {
  return useQuery({
    queryKey: eventSummaryQueryKey(id),
    queryFn: () => fetchEventSummary(id as string),
    enabled: !!id && enabled,
  });
}

export function useCreateEvent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateEventInput) => api.post<{ event: EventRecord }>("/api/events", data).then((r) => r.event),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["events"] });
      queryClient.invalidateQueries({ queryKey: ["onboarding"] });
    },
  });
}

export function useUpdateEvent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateEventInput }) =>
      api.patch<{ event: EventRecord }>("/api/events/" + id, data).then((r) => r.event),
    onSuccess: (event) => {
      queryClient.setQueryData(["event", event.id], event);
      queryClient.invalidateQueries({ queryKey: ["events"] });
      queryClient.invalidateQueries({ queryKey: ["onboarding"] });
    },
  });
}

export function useArchiveEvent() {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: (id: string) => api.delete("/api/events/" + id), onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["events"] }); queryClient.invalidateQueries({ queryKey: ["onboarding"] }); } });
}
export function useDuplicateEvent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<{ event: { id: string; title: string } }>("/api/events/" + id + "/duplicate").then((r) => r.event),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["events"] }); queryClient.invalidateQueries({ queryKey: ["onboarding"] }); },
  });
}
export function useRestoreEvent() {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: (id: string) => api.post("/api/events/" + id + "/restore"), onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["events"] }); queryClient.invalidateQueries({ queryKey: ["onboarding"] }); } });
}

export function usePublishEvent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<{ event: EventRecord }>(`/api/events/${id}/publish`),
    onSuccess: (result) => {
      queryClient.setQueryData(["event", result.event.id], result.event);
      queryClient.invalidateQueries({ queryKey: ["events"] });
      queryClient.invalidateQueries({ queryKey: ["onboarding"] });
    },
  });
}


export function useEventModules(id: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ["event-modules", id],
    queryFn: () => api.get<{ modules: Array<{ id: string; eventId: string; moduleType: EventModule; enabled: boolean; config?: unknown }> }>(`/api/events/${id}/modules`).then((r) => r.modules),
    enabled: !!id && enabled,
  });
}

export function useSetEventModule() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ eventId, moduleType, enabled }: { eventId: string; moduleType: EventModule; enabled: boolean }) =>
      api.put<{ module: { id: string; eventId: string; moduleType: EventModule; enabled: boolean; config?: unknown } }>(`/api/events/${eventId}/modules/${moduleType}`, { enabled }).then((r) => r.module),
    onSuccess: (module) => {
      queryClient.invalidateQueries({ queryKey: ["event-modules", module.eventId] });
      queryClient.invalidateQueries({ queryKey: ["event", module.eventId] });
    },
  });
}

// ---------------------------------------------------------------------------
// Cancellation (server/src/lib/eventCancellation.ts). Cancelling refunds every
// paid order and notifies attendees and exhibitors in the background.
// ---------------------------------------------------------------------------

export interface EventCancellationPreview {
  eventStatus: EventStatus;
  canCancel: boolean;
  alreadyCancelled: boolean;
  refunds: { orders: number; ticketOrders: number; stallBookings: number; /** Null without payment:view. */ totalAmount: number | null; /** Payment fees that come off the organizer's ExhibitTix balance. */ feeAmount?: number | null; currency: "INR" };
  notRefunded: { checkedIn: number; free: number; directToOrganizer?: number };
  notices: { attendees: number; exhibitors: number; withoutEmail?: number };
}

export interface EventCancellationStatus {
  id: string;
  status: "QUEUED" | "RUNNING" | "COMPLETED";
  createdAt: string;
  completedAt: string | null;
  reason: string | null;
  noticesQueued: boolean;
  lastError: string | null;
  counts: { total: number; queued: number; pending: number; refunded: number; failed: number; skipped: number };
  /** Null without payment:view. */
  amounts: { queued: number; pending: number; refunded: number; failed: number } | null;
  issues: Array<{ itemId: string; kind: "EVENT_TICKET_ORDER" | "EXHIBITION_TICKET" | "STALL_BOOKING"; status: "failed" | "skipped"; reason: string | null; amount: number | null; paymentId: string | null }>;
  canRetry: boolean;
}

export const fetchEventCancellationPreview = (id: string) =>
  api.get<{ preview: EventCancellationPreview }>(`/api/events/${id}/cancellation/preview`).then((r) => r.preview);

export const eventCancellationQueryKey = (id: string | undefined) => ["event", id, "cancellation"] as const;

/** Polls while refunds are still being requested or awaiting the payment provider. */
export function useEventCancellation(id: string | undefined, enabled = true) {
  return useQuery({
    queryKey: eventCancellationQueryKey(id),
    queryFn: () => api.get<{ cancellation: EventCancellationStatus | null }>(`/api/events/${id}/cancellation`).then((r) => r.cancellation),
    enabled: !!id && enabled,
    refetchInterval: (query) => {
      const data = query.state.data;
      if (!data) return false;
      if (data.status !== "COMPLETED") return 3_000;
      return data.counts.pending > 0 ? 30_000 : false;
    },
  });
}

export function useCancelEvent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason?: string }) =>
      api.post<{ event: EventRecord; cancellation: { id: string; status: string } }>(`/api/events/${id}/cancel`, reason ? { reason } : {}),
    onSuccess: (_data, { id }) => {
      queryClient.invalidateQueries({ queryKey: ["events"] });
      queryClient.invalidateQueries({ queryKey: ["event", id] });
    },
  });
}

export function useRetryCancellationRefunds() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<{ cancellationId: string; requeued: number }>(`/api/events/${id}/cancellation/retry`),
    onSuccess: (_data, id) => queryClient.invalidateQueries({ queryKey: eventCancellationQueryKey(id) }),
  });
}
