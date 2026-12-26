import type { Exhibition, KycStatus } from "./exhibitor";

export type DiscoverType = "events" | "organizers";

export interface OrganizerSearchResult {
  id: string;
  slug: string | null;
  name: string;
  logoUrl: string | null;
  description: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  kycStatus: KycStatus;
  createdAt: string;
  /** Followers, and public events that have not ended yet. */
  _count: { follows: number; events: number };
  /** Public rating across the organizer's events that show one; null when none does. */
  rating?: { average: number; count: number; events: number } | null;
}

export interface DiscoverEventsResponse {
  type: "events";
  items: Exhibition[];
  total: number;
  page: number;
  pageSize: number;
}

export interface DiscoverOrganizersResponse {
  type: "organizers";
  items: OrganizerSearchResult[];
  total: number;
  page: number;
  pageSize: number;
}
