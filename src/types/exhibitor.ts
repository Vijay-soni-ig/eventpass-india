import type { TicketSummary } from "@/types/event";
export type ExhibitionStatus = 'draft' | 'live' | 'paused' | 'completed' | 'cancelled';
export type Visibility = 'public' | 'private';
export type StallType = 'premium' | 'standard' | 'basic' | 'corner' | 'island';
export type StallStatus = 'available' | 'reserved' | 'sold';
export type PaymentStatus = 'created' | 'pending' | 'paid' | 'failed' | 'cancelled' | 'refunded' | 'partially_refunded';
export type KycStatus = 'pending' | 'verified';

export interface OrganizerSocialLink {
  id: string;
  platform: string;
  url: string;
  sortOrder?: number;
  active?: boolean;
}

// Phase 22.2 — organizer gallery/media. The dashboard shape includes
// moderation fields (active/archivedAt); the public shape (see
// usePublicOrganizerGallery) only ever returns id/imageUrl/caption/altText/
// isFeatured — never archivedAt or organizerId.
export interface OrganizerGalleryMedia {
  id: string;
  organizerId?: string;
  imageUrl: string;
  caption: string | null;
  altText: string | null;
  sortOrder: number;
  isFeatured: boolean;
  active: boolean;
  archivedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

// Phase 22.1 — organizer public profile. Bank/tax fields are only ever
// populated by the server for a caller who can manage the profile (see
// routes/organizerProfile.ts's BANK_AND_TAX_FIELDS redaction) — they're
// simply absent (null) otherwise, and never present at all in the public
// GET /api/public/organizers/:slug response.
export interface OrganizerOnboardingProfile {
  discoverySources: string[];
  eventFrequency: string | null;
  typicalEventSize: string | null;
  skippedAt?: string | null;
  completedAt?: string | null;
}

export interface Organizer {
  id: string;
  name: string;
  /** Public profile only: the average across events that show their rating, how many answers, and how many events. */
  rating?: { average: number; count: number; events: number } | null;
  businessType: string | null;
  address: string | null;
  gst: string | null;
  pan: string | null;
  website: string | null;
  logoUrl: string | null;
  coverImageUrl: string | null;
  brandPrimaryColor: string | null;
  brandSecondaryColor: string | null;
  kycStatus: KycStatus;
  description: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  publicEmail: string | null;
  publicPhone: string | null;
  publicProfileEnabled: boolean;
  slug: string | null;
  onboardingProfile?: OrganizerOnboardingProfile | null;
  createdAt: string;
  socialLinks?: OrganizerSocialLink[];
  _count?: { follows: number; exhibitions?: number; events?: number };
}

export interface Business {
  id: string;
  ownerId: string;
  companyName: string | null;
  businessType: string | null;
  address: string | null;
  gst: string | null;
  pan: string | null;
  /** CIN / LLPIN / Shop Act registration number. */
  registrationNumber: string | null;
  website: string | null;
  logoUrl: string | null;
  brochureUrl: string | null;
  brandPrimaryColor: string | null;
  brandSecondaryColor: string | null;
  kycStatus: KycStatus;
  kycWorkflowStatus: "pending" | "submitted" | "under_review" | "verified" | "resubmission_required";
  suspended?: boolean;
  bankAccountName: string | null;
  bankAccountNumber: string | null;
  bankIfsc: string | null;
  taxCategory: string | null;
  invoicePreference: string | null;
  bankVerified: boolean;
  directoryListed?: boolean;
  directoryTagline?: string | null;
  directoryCity?: string | null;
  /** What the business exhibits, comma separated; shown to visitors. */
  products?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TicketType {
  id: string;
  exhibitionId: string;
  name: string;
  price: string | number;
  quantity: number;
  taxPercent: string | number;
  visible: boolean;
  description: string | null;
  /** Good for every day of the exhibition instead of one chosen day. */
  allDays?: boolean;
  saleStartsAt: string | null;
  saleEndsAt: string | null;
  createdAt: string;
  // Phase 21C (P2-3): only populated by GET /api/public/exhibitions/:id
  // (the public exhibition detail endpoint) — actual remaining stock
  // (quantity minus still-consuming bookings), not the raw total allotment.
  // Absent from every other endpoint that returns a TicketType.
  remaining?: number;
  /** Canonical Event ticket row paired with this legacy Exhibition ticket, when linked. */
  eventTicketTypeId?: string | null;
}

export interface Stall {
  id: string;
  exhibitionId: string;
  code: string | null;
  stallType: StallType | null;
  size: string | null;
  /** Organizer-defined grouping ("Entrance", "Hall A north"); coloured on the map and priced in bulk. */
  zone?: string | null;
  /** Facility tags (power, water, ...) and a short note the organizer added for exhibitors. */
  features?: string[];
  note?: string | null;
  /** Organizer holds (organizer view): an active hold keeps the stall for one exhibitor. */
  holdActive?: boolean;
  heldForName?: string | null;
  /** Only from GET /api/exhibitions/:id/stalls: who a reserved stall is waiting on, and until when. */
  reservation?: { forName: string | null; paymentStarted: boolean; expiresAt: string | null } | null;
  heldUntil?: string | null;
  holdNote?: string | null;
  price: string | number;
  status: StallStatus;
  posX: string | number | null;
  posY: string | number | null;
  width: string | number | null;
  height: string | number | null;
  buyerName?: string | null;
  buyerEmail?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EventCardFacts {
  tickets: TicketSummary | null;
  interested: number;
  /** The event's own public rating, else its organizer's. */
  rating: { average: number; count: number; of: "event" | "organizer" } | null;
}

export interface Exhibition {
  id: string;
  eventId: string | null;
  /** The organizer that owns it (organizer API only). */
  organizerId?: string;
  /** True only when both server-side linked-Exhibition checkout guards are enabled and all visible ticket mappings exist. */
  linkedEventCheckoutEnabled?: boolean;
  /** Organizer opt-in: KYC-verified exhibitors are approved automatically when they apply. Off by default. */
  autoApproveVerifiedExhibitors?: boolean;
  ownerId: string;
  name: string;
  category: string | null;
  description: string | null;
  venue: string | null;
  city: string | null;
  startDate: string | null;
  endDate: string | null;
  coverImageUrl: string | null;
  floorPlanUrl: string | null;
  status: ExhibitionStatus;
  visibility: Visibility;
  refundPolicy: string | null;
  /** Exhibitors can take a stall from this moment on; empty = as soon as they are approved. */
  stallBookingOpensAt?: string | null;
  timezone?: string | null;
  terms: string | null;
  createdAt: string;
  updatedAt: string;
  /** Public event lists only: what a card says besides the name, day and place. All counted by the server. */
  card?: EventCardFacts;
  ticketTypes?: TicketType[];
  stalls?: Stall[];
  _count?: { stallBookings: number };
  // Phase 25 — organizer-managed Exhibition Details content. Only present on
  // GET /api/public/exhibitions/:id (already filtered server-side to
  // active:true rows only, ordered by sortOrder — see routes/public.ts).
  media?: { id: string; imageUrl: string; altText: string | null; caption: string | null; sortOrder: number }[];
  schedules?: { id: string; date: string; startTime: string | null; endTime: string | null; title: string; description: string | null; sortOrder: number }[];
  highlights?: { id: string; title: string; description: string | null; iconKey: string | null; sortOrder: number }[];
  audiences?: { id: string; name: string; description: string | null; sortOrder: number }[];
  faqs?: { id: string; question: string; answer: string; sortOrder: number }[];
  // Phase 22.4 — present on discovery/search results (GET
  // /api/public/discover?type=events). Phase 23.2 — also present on the
  // single-exhibition detail endpoint (GET /api/public/exhibitions/:id).
  // Not present on the plain GET /api/public/exhibitions list endpoint.
  organizer?: { id: string; name: string; slug: string | null; logoUrl: string | null; kycStatus: KycStatus };
}

export interface Payment {
  id: string;
  amount: string | number;
  baseAmount?: string | number;
  currency: string;
  gateway: string | null;
  gatewayRefId: string | null;
  status: PaymentStatus;
  refundedAmount?: string | number;
  createdAt: string;
  updatedAt: string;
}

export interface StallBooking {
  id: string;
  stallId: string;
  exhibitionId: string;
  buyerUserId: string | null;
  buyerName: string | null;
  buyerEmail: string | null;
  amountPaid: string | number;
  paymentStatus: PaymentStatus;
  paymentId?: string | null;
  createdAt: string;
  exhibition?: Exhibition;
  stall?: Stall;
  payment?: Payment;
  /** Set when this pays one part of a payment plan. */
  instalment?: { number: number; schedule: { _count: { instalments: number } } } | null;
  addOnItems?: Array<{
    id: string;
    exhibitionAddOnId: string | null;
    name: string;
    description: string | null;
    unitPrice: string | number;
    quantity: number;
    lineTotal: string | number;
    createdAt: string;
  }>;
}
