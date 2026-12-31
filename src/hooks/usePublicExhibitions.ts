import { useQuery } from "@tanstack/react-query";
import { api, ApiError, isUnreachable } from "@/lib/apiClient";
import { getOrSaved, mapAnswers, savedCopyOptions } from "@/lib/offlineMap";
import type { PublicEventRating, TicketSummary } from "@/types/event";
import type { Exhibition, KycStatus, StallStatus, StallType } from "@/types/exhibitor";

export interface PublicExhibitor {
  id: string;
  boothNumber: string | null;
  business: {
    id: string;
    companyName: string | null;
    businessType: string | null;
    logoUrl: string | null;
    kycStatus: KycStatus;
    /** What they exhibit, comma separated; null when they have not said. */
    products?: string | null;
    /** They have a public page of their own to open. */
    hasPage?: boolean;
  };
  /** Stalls this exhibitor has paid for; used to find them on the map. */
  stalls?: Array<{ id: string; code: string | null }>;
}

export interface PublicExhibitorsResponse {
  exhibitors: PublicExhibitor[];
  total: number;
  page: number;
  pageSize: number;
  /** Products several exhibitors show, to narrow a long list by. Only with the first page of the whole list. */
  products?: string[];
}

// The QueryClient uses TanStack Query's default retry policy (3 attempts
// with exponential backoff, ~7+ seconds total) — fine for an authenticated
// dashboard where a transient blip is worth retrying quietly, but these two
// hooks back the public homepage and exhibition-detail pages, a visitor's
// first impression. A single quick retry keeps `isError` from taking many
// seconds to become true, so a real outage shows an error state promptly
// instead of leaving the visitor on "Loading..." far longer than necessary.
const PUBLIC_QUERY_OPTIONS = { retry: 1, retryDelay: 500 } as const;

/** Public Event list item as returned by GET /api/public/events. */
export interface PublicEventListItem {
  id: string;
  title: string;
  description: string | null;
  eventType: string;
  category: { id: string; name: string; slug: string } | null;
  startDate: string | null;
  endDate: string | null;
  venue: string | null;
  city: string | null;
  coverImageUrl: string | null;
  organizer: { id: string; name: string; slug: string | null; logoUrl: string | null };
  exhibition: { id: string } | null;
  ticketSummary?: TicketSummary | null;
  interestedCount?: number;
  rating?: PublicEventRating | null;
  organizerRating?: (PublicEventRating & { events: number }) | null;
}

/**
 * Event list item -> the Exhibition-shaped card contract used across public
 * discovery. `id` is the linked Exhibition id when there is one, otherwise the
 * Event id; `eventId` is always the Event id (used for the canonical /event/:id link).
 */
export function mapPublicEventToExhibition(event: PublicEventListItem): Exhibition {
  return {
    id: event.exhibition?.id ?? event.id,
    eventId: event.id,
    ownerId: event.organizer.id,
    name: event.title,
    category: event.category?.name ?? null,
    description: event.description,
    venue: event.venue,
    city: event.city,
    startDate: event.startDate,
    endDate: event.endDate,
    coverImageUrl: event.coverImageUrl,
    floorPlanUrl: null,
    card: {
      tickets: event.ticketSummary ?? null,
      interested: event.interestedCount ?? 0,
      rating: event.rating ? { average: event.rating.average, count: event.rating.count, of: "event" } : event.organizerRating ? { average: event.organizerRating.average, count: event.organizerRating.count, of: "organizer" } : null,
    },
    status: "live",
    visibility: "public",
    refundPolicy: null,
    terms: null,
    createdAt: event.startDate ?? new Date(0).toISOString(),
    updatedAt: event.startDate ?? new Date(0).toISOString(),
  };
}

export function usePublicExhibitions() {
  return useQuery({
    // 001E homepage read cutover: the homepage keeps its established
    // Exhibition-shaped card contract, but the source of truth is now the
    // canonical Event discovery API. This lets standalone Universal Events
    // participate in homepage discovery without requiring an Exhibition row.
    queryKey: ["public-events", { source: "homepage" }],
    queryFn: async () => {
      const response = await api.get<{ events: PublicEventListItem[] }>("/api/public/events?sort=newest&limit=50");
      return response.events.map(mapPublicEventToExhibition);
    },
    ...PUBLIC_QUERY_OPTIONS,
  });
}

/** `offline`: with no connection, show the copy saved with the hall map (only for a page that says so). */
export function usePublicExhibition(id: string | undefined, offline = false) {
  const path = mapAnswers.exhibition(id ?? "");
  return useQuery({
    queryKey: ["public-exhibitions", id],
    queryFn: ({ client, queryKey }) =>
      (offline
        ? getOrSaved<{ exhibition: Exhibition }>(path, (late) => client.setQueryData(queryKey, late.exhibition))
        : api.get<{ exhibition: Exhibition }>(path)
      ).then((r) => r.exhibition),
    enabled: !!id,
    ...PUBLIC_QUERY_OPTIONS,
    ...(offline ? savedCopyOptions(path) : {}),
  });
}

// Deliberately narrower than the full `Stall` type: the public floor-plan
// endpoint (server/src/routes/public.ts) only ever selects these fields —
// never buyerName/buyerEmail or any other private commercial data. Typing
// this as `Stall` would claim fields (exhibitionId, posX/posY, buyerName,
// createdAt, ...) that are never actually present on the wire.
/** How an exhibitor's stall looks in the 3D hall; what it does not have is left out. */
export interface PublicBoothDesign {
  wallColor: string;
  counter?: { at: "back" | "front"; color: string };
  screen?: { color: string; text: string | null };
  banner?: { at: "left" | "right"; color: string; text: string | null };
}

export interface PublicStallExhibitor {
  name: string;
  logoUrl: string | null;
  /** Absent on older responses. */
  verified?: boolean;
  /** What they exhibit, comma separated; null when they have not said. */
  products?: string | null;
  /** Present only when they chose to be in the public exhibitor directory. */
  directory?: { id: string; tagline: string | null; website: string | null };
  /** Their booth design, once the organizer approved it. */
  booth?: PublicBoothDesign;
}

export interface PublicStallSummary {
  id: string;
  code: string | null;
  stallType: StallType | null;
  /** Organizer's size label, e.g. "3 x 3 m"; absent on older responses. */
  size?: string | null;
  /** Organizer-defined grouping; absent on older responses. */
  zone?: string | null;
  /** Facility tags and a short organizer note; absent on older responses. */
  features?: string[];
  note?: string | null;
  /** Exhibitor view only: the organizer is holding this stall for you, so you can reserve it. */
  heldForYou?: boolean;
  /** Who is exhibiting from a sold stall (confirmed exhibitors only, public name). */
  exhibitor?: PublicStallExhibitor | null;
  price: string | number;
  status: StallStatus;
}

export interface PublicFloorPlanObject {
  id: string;
  stallId: string;
  x: string | number;
  y: string | number;
  width: string | number;
  height: string | number;
  rotation: string | number;
  zIndex: number;
  labelVisible: boolean;
  stall: PublicStallSummary;
}

export interface PublicFloorPlanElement {
  id: string;
  type: string;
  label: string | null;
  x: string | number;
  y: string | number;
  width: string | number;
  height: string | number;
  rotation: string | number;
  zIndex: number;
}

export interface PublicFloorPlan {
  id: string;
  /** The hall this plan covers (present on plans served after halls were introduced). */
  hall?: { id: string; name: string };
  exhibitionId: string;
  name: string;
  backgroundUrl: string | null;
  /** Display settings for the background; absent on older responses (treated as 100 / 100 / contain). */
  backgroundOpacity?: number;
  backgroundBrightness?: number;
  backgroundFit?: "contain" | "cover" | "stretch";
  /** Metres per canvas unit; null/absent when the organizer has not calibrated the plan. */
  scaleMetresPerUnit?: number | null;
  canvasWidth: string | number;
  canvasHeight: string | number;
  publishedAt: string | null;
  objects: PublicFloorPlanObject[];
  /** Aisles, entrances, labels... Absent on plans published before elements existed. */
  elements?: PublicFloorPlanElement[];
}

/**
 * The published floor-plan map is optional — most exhibitions haven't
 * published one, in which case the endpoint 404s. That's an expected "no
 * data" outcome, not an error state, so we disable retries and translate a
 * 404 into `null` via `select` rather than letting it surface as `isError`.
 */
export function usePublicFloorPlan(exhibitionId: string | undefined) {
  return useQuery({
    queryKey: ["public-floor-plan", exhibitionId],
    queryFn: async () => {
      try {
        const res = await api.get<{ floorPlan: PublicFloorPlan }>(`/api/public/exhibitions/${exhibitionId}/floor-plan`);
        return res.floorPlan;
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },
    enabled: !!exhibitionId,
    retry: false,
  });
}

/**
 * Every hall's published plan, in hall order. Unlike the single-plan hook an
 * empty list is a normal answer ("nothing published"), not a 404.
 */
export function usePublicFloorPlans(exhibitionId: string | undefined, offline = false) {
  const path = mapAnswers.floorPlans(exhibitionId ?? "");
  return useQuery({
    queryKey: ["public-floor-plans", exhibitionId],
    queryFn: ({ client, queryKey }) =>
      (offline
        ? getOrSaved<{ floorPlans: PublicFloorPlan[] }>(path, (late) => client.setQueryData(queryKey, late.floorPlans))
        : api.get<{ floorPlans: PublicFloorPlan[] }>(path)
      ).then((r) => r.floorPlans),
    enabled: !!exhibitionId,
    // Only a server that could not be reached is worth asking again.
    retry: (failures, error) => failures < 2 && isUnreachable(error),
    ...(offline ? savedCopyOptions(path) : {}),
  });
}

export function usePublicExhibitionExhibitors(id: string | undefined, page = 1, search = "") {
  const q = search.trim();
  return useQuery({
    queryKey: ["public-exhibition-exhibitors", id, page, q],
    queryFn: () =>
      api.get<PublicExhibitorsResponse>(`/api/public/exhibitions/${id}/exhibitors?page=${page}${q ? `&q=${encodeURIComponent(q)}` : ""}`),
    placeholderData: (previous) => previous,
    enabled: !!id,
    ...PUBLIC_QUERY_OPTIONS,
  });
}
