import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import { getOrSaved, mapAnswers, savedCopyOptions } from "@/lib/offlineMap";
import type { GroupDiscountTier } from "@/lib/groupDiscount";
import type { UniversalEventDetail, UniversalEventListResponse, UniversalEventParticipant } from "@/types/event";

export interface PublicEventGenre { id: string; name: string; slug: string; }
export interface PublicEventLanguage { id: string; name: string; slug: string; }
export interface PublicEventFormat { id: string; name: string; slug: string; }
/** A top-level category with its active genres (sub-categories). */
export interface PublicEventCategory { id: string; name: string; slug: string; description: string | null; parentCategoryId: string | null; genres: PublicEventGenre[]; }

export type PublicEventSort = "soonest" | "newest" | "title" | "price-low" | "price-high" | "popular" | "rating";

export interface PublicEventParams {
  q?: string; eventType?: string; exhibitorEligible?: boolean; categoryId?: string; genreId?: string; languageId?: string; formatId?: string; attendance?: "online" | "in_person"; city?: string; dateFrom?: string; dateTo?: string;
  /** Exhibitor discovery: venue state, and the price band of stalls that can still be booked. */
  state?: string; minPrice?: number; maxPrice?: number;
  /** "free": events with at least one free ticket type. (Not the stall price band above.) */
  price?: "free";
  /** "4": rated 4 stars or more (a past event by its own rating, an upcoming one by its organizer's). */
  rated?: "4";
  /** price-low / price-high follow the card's "From" price; popular: saves, tickets and registrations; rating: as rated above. */
  sort?: PublicEventSort; page?: number; limit?: number;
  /** "upcoming" (default) hides events that have finished; "past" lists them, most recent first. */
  when?: "upcoming" | "past";
}

export interface PublicEventFilterOptions {
  cities: string[];
  states: string[];
  priceBounds: { min: number | null; max: number | null };
}
export function usePublicEventFilterOptions() {
  return useQuery({
    queryKey: ["public-event-filters"],
    queryFn: () => api.get<PublicEventFilterOptions>("/api/public/event-filters"),
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });
}

/** Cities that have upcoming public events, with how many. For the events page's city filter. */
export function usePublicEventCities() {
  return useQuery({
    queryKey: ["public-event-cities"],
    queryFn: () => api.get<{ cities: Array<{ city: string; count: number }> }>("/api/public/event-cities").then((r) => r.cities),
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });
}

/** Cities of organizers listed in "Find organizers" (their own city, so ones with nothing upcoming count too). */
export function usePublicOrganizerCities() {
  return useQuery({
    queryKey: ["public-organizer-cities"],
    queryFn: () => api.get<{ cities: Array<{ city: string; count: number }> }>("/api/public/organizer-cities").then((r) => r.cities),
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });
}

export interface PublicStallTypeSummary {
  stallType: string | null; size: string | null; priceFrom: number; priceTo: number; available: number; total: number;
}
export interface PublicStallsSummary {
  summary: { startingPrice: number | null; available: number; total: number };
  types: PublicStallTypeSummary[];
}
/** Stall inventory of one public event grouped by type and size. */
export function usePublicEventStalls(id: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ["public-event-stalls", id],
    queryFn: () => api.get<PublicStallsSummary>(`/api/public/events/${id}/stalls-summary`),
    enabled: Boolean(id) && enabled,
    staleTime: 30 * 1000,
    retry: 1,
  });
}
export interface PublicEventTicketType {
  id: string; eventTicketTypeId?: string | null; name: string; description: string | null; price: number | string; currency: string;
  capacity: number; maxPerOrder: number; maxPerAttendee: number; saleStartsAt: string | null;
  saleEndsAt: string | null; sortOrder: number; remaining: number; soldOut: boolean;
  /** The organizer's "Filling fast" rule, decided by the server. */
  lowStock?: boolean;
  /** Exhibitions: good for every day, so no day is chosen. */
  allDays?: boolean;
  /** Sold by choosing a seat on the seat map (at checkout). */
  seated?: boolean;
}
export interface PublicEventTicketsResponse {
  event: Pick<UniversalEventDetail, "id" | "title" | "startDate" | "endDate" | "timezone" | "venue" | "city" | "coverImageUrl">;
  ticketTypes: PublicEventTicketType[];
  /** Present only when the Event ticket catalog is still backed by the Exhibition booking domain. */
  legacyExhibitionId?: string | null;
  linkedEventCheckoutEnabled?: boolean;
  /** True once the event is over: no tickets are on sale and the list is empty. */
  ended?: boolean;
  /** False while the organizer has no way to be paid: paid ticket types are listed but not on sale. Free ones are. */
  paidTicketsOnSale?: boolean;
  /** Automatic group discount tiers ("5+ tickets, 10% off"). */
  groupDiscounts?: GroupDiscountTier[];
  /** When the next ticket type goes on sale, while one is still ahead. */
  nextSaleStartsAt?: string | null;
  /** Buyers go through a waiting line. It opens 30 minutes before the sale. */
  ticketLine?: boolean;
}
function queryString(params: PublicEventParams) {
  const q = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => { if (value !== undefined && value !== "") q.set(key, String(value)); });
  return q.toString();
}
/** Active event formats (session styles), for the events page Format filter. */
export function usePublicEventFormats() {
  return useQuery({
    queryKey: ["public-event-formats"],
    queryFn: () => api.get<{ formats: PublicEventFormat[] }>("/api/public/event-formats").then((r) => r.formats),
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });
}

/** Active event languages, for the events page Language filter. */
export function usePublicEventLanguages() {
  return useQuery({
    queryKey: ["public-event-languages"],
    queryFn: () => api.get<{ languages: PublicEventLanguage[] }>("/api/public/event-languages").then((r) => r.languages),
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });
}

export function usePublicEventCategories() {
  return useQuery({
    queryKey: ["public-event-categories"],
    queryFn: () => api.get<{ categories: PublicEventCategory[] }>("/api/public/event-categories"),
    staleTime: 5 * 60 * 1000,
  });
}
export function usePublicEvents(params: PublicEventParams = {}, enabled = true) {
  return useQuery({
    queryKey: ["public-events", params],
    queryFn: () => api.get<UniversalEventListResponse>(`/api/public/events?${queryString(params)}`),
    enabled,
    retry: 1,
  });
}
/** The same list, grown page by page with "Show more". Coming back to it keeps every page already opened. */
export function usePublicEventPages(params: Omit<PublicEventParams, "page">, firstPage = 1) {
  return useInfiniteQuery({
    queryKey: ["public-event-pages", params, firstPage],
    queryFn: ({ pageParam }) => api.get<UniversalEventListResponse>(`/api/public/events?${queryString({ ...params, page: pageParam })}`),
    initialPageParam: firstPage,
    getNextPageParam: (last) => (last.page * last.pageSize < last.total ? last.page + 1 : undefined),
    staleTime: 60_000,
    retry: 1,
  });
}

/** Top-level categories with something coming up, most events first, in one city or everywhere. */
export function useEventCategoryCounts(city: string) {
  return useQuery({
    queryKey: ["public-event-category-counts", city.toLowerCase()],
    queryFn: () => api.get<{ categories: Array<{ id: string; name: string; count: number }> }>(`/api/public/event-category-counts${city ? `?city=${encodeURIComponent(city)}` : ""}`).then((r) => r.categories),
    placeholderData: (previous) => previous,
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });
}
export interface PublicEventResponse { event: UniversalEventDetail; linkedExhibitionId: string | null; ended: boolean }

/** `offline`: with no connection, show the copy saved with the hall map (only for a page that says so). */
export function usePublicEvent(id: string | undefined, enabled = true, offline = false) {
  const path = mapAnswers.event(id ?? "");
  return useQuery({
    queryKey: ["public-event", id],
    queryFn: ({ client, queryKey }) =>
      offline ? getOrSaved<PublicEventResponse>(path, (late) => client.setQueryData(queryKey, late)) : api.get<PublicEventResponse>(path),
    enabled: Boolean(id) && enabled,
    retry: false,
    ...(offline ? savedCopyOptions(path) : {}),
  });
}
export function usePublicEventTickets(id: string | undefined, enabled = false) {
  return useQuery({
    queryKey: ["public-event-tickets", id],
    queryFn: () => api.get<PublicEventTicketsResponse>(`/api/public/events/${id}/tickets`),
    enabled: Boolean(id) && enabled,
    staleTime: 30 * 1000,
    retry: 1,
  });
}
export interface PublicParticipantDiscoveryParams {
  q?: string;
  type?: "SPEAKER" | "SPONSOR" | "VENDOR" | "PARTNER" | "CUSTOM";
  sort?: "featured" | "name" | "organization" | "newest";
  page?: number;
  limit?: number;
}

export interface PublicParticipantDiscoveryResponse {
  participants: UniversalEventParticipant[];
  total: number;
  page: number;
  pageSize: number;
  hasNextPage: boolean;
}

export function usePublicEventParticipants(
  id: string | undefined,
  params: PublicParticipantDiscoveryParams = {},
  enabled = false,
) {
  const queryString = new URLSearchParams(
    Object.entries(params).filter(([, value]) => value !== undefined && value !== "") as Array<[string, string]>,
  ).toString();

  return useQuery({
    queryKey: ["public-event-participants", id, params],
    queryFn: () => api.get<PublicParticipantDiscoveryResponse>(
      `/api/public/events/${id}/participants${queryString ? `?${queryString}` : ""}`,
    ),
    enabled: Boolean(id) && enabled,
    retry: 1,
  });
}

export interface PublicParticipantProfileResponse {
  event: {
    id: string; title: string; startDate: string | null; endDate: string | null;
    timezone: string; venue: string | null; city: string | null;
    organizer: { name: string; slug: string | null };
  };
  participant: {
    id: string; participantType: string; customType: string | null; name: string;
    title: string | null; organization: string | null; bio: string | null;
    website: string | null; photoUrl: string | null; sortOrder: number;
    sponsorProfile: {
      logoUrl: string | null; brandPrimaryColor: string | null; brandSecondaryColor: string | null;
      displayWebsite: string | null; benefitsOverride: string[] | null; deliverablesOverride: string[] | null;
      package: { name: string; description: string | null; benefits: string[]; deliverables: string[]; status: "ACTIVE" | "INACTIVE" | "ARCHIVED" } | null;
    } | null;
    vendorProfile: {
      serviceArea: string | null; operatingHours: string | null; displayWebsite: string | null;
      services: Array<{ name: string; description: string | null; category: string | null }>;
    } | null;
  };
  media: Array<{
    id: string; kind: "PROFILE_IMAGE" | "LOGO" | "GALLERY"; fileUrl: string;
    altText: string | null; caption: string | null; sortOrder: number;
  }>;
}

export function usePublicParticipantProfile(eventId: string | undefined, participantId: string | undefined) {
  return useQuery({
    queryKey: ["public-participant-profile", eventId, participantId],
    queryFn: () => api.get<PublicParticipantProfileResponse>(`/api/public/events/${eventId}/participants/${participantId}/profile`),
    enabled: Boolean(eventId) && Boolean(participantId),
    retry: false,
  });
}

export interface PublicParticipantSession {
  id: string;
  title: string;
  description: string | null;
  date: string;
  startTime: string;
  endTime: string;
  timezone: string;
  room: string | null;
  speakers: Array<{
    role: "PRIMARY" | "MODERATOR" | "PANELIST";
    participant: { id: string; name: string; title: string | null; organization: string | null; photoUrl: string | null };
  }>;
}

/** The event's published sessions, for its schedule. Only asked for when the Sessions module is on. */
export function usePublicEventSessions(eventId: string | undefined, enabled = true, offline = false) {
  const path = mapAnswers.sessions(eventId ?? "");
  type Sessions = { sessions: PublicParticipantSession[] };
  return useQuery({
    queryKey: ["public-event-sessions", eventId],
    queryFn: ({ client, queryKey }) => (offline ? getOrSaved<Sessions>(path, (late) => client.setQueryData(queryKey, late)) : api.get<Sessions>(path)),
    enabled: Boolean(eventId) && enabled,
    retry: 1,
    staleTime: 30 * 1000,
    ...(offline ? savedCopyOptions(path) : {}),
  });
}

export function usePublicParticipantSessions(eventId: string | undefined, participantId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ["public-participant-sessions", eventId, participantId],
    queryFn: () => api.get<{ sessions: PublicParticipantSession[] }>(`/api/public/events/${eventId}/participants/${participantId}/sessions`),
    enabled: Boolean(eventId) && Boolean(participantId) && enabled,
    retry: 1,
    staleTime: 30 * 1000,
  });
}
