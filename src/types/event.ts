export interface UniversalEventListItem {
  id: string; title: string; slug: string | null; description: string | null; eventType: string;
  categoryId: string | null; category: { id: string; name: string; slug: string } | null;
  /** Optional genre: a sub-category of the category (Music -> Bollywood). */
  genreId?: string | null; genre?: { id: string; name: string; slug: string } | null;
  /** Languages the event is held in. */
  languages?: { id: string; name: string; slug: string }[];
  /** Where it happens, and its session style (Talk, Workshop...). */
  attendanceMode?: "IN_PERSON" | "ONLINE" | "HYBRID";
  /** Organizer view only: where ticket holders join an online or hybrid event. */
  onlineJoinUrl?: string | null;
  format?: { id: string; name: string; slug: string } | null;
  status: string; visibility: string; startDate: string | null; endDate: string | null; startTime?: string | null; endTime?: string | null; timezone: string;
  venue: string | null; city: string | null;
  coverImageUrl: string | null;
  organizer: { id: string; name: string; slug: string | null; logoUrl: string | null };
  exhibition: { id: string } | null;
  /** Only returned for exhibitor discovery (exhibitorEligible=true) of events that sell stalls. */
  stallSummary?: StallSummary | null;
  /** Discovery list only: cheapest and dearest ticket still in stock, or null when no ticket is on sale. */
  ticketSummary?: TicketSummary | null;
  /** Discovery list only: a paid Featured listing is running for this event. */
  featured?: boolean;
  /** Discovery list only: how many people said they are interested or going. */
  interestedCount?: number;
  rating?: PublicEventRating | null;
  /** Discovery list only: how many people saved this event. */
  savedCount?: number;
  /** Discovery list only: when the event has no public rating of its own (every upcoming one), its organizer's. */
  organizerRating?: (PublicEventRating & { events: number }) | null;
}
export interface TicketSummary { minPrice: number; maxPrice: number; soldOut: boolean; currency: "INR"; /** Tickets left, only once the organizer's "Filling fast" rule applies. */ fewLeft?: number }
/** Stall inventory at a glance: cheapest price, free stalls and total stalls. */
export interface StallSummary { startingPrice: number | null; available: number; total: number }
export interface UniversalEventListResponse { events: UniversalEventListItem[]; total: number; page: number; pageSize: number; }
export interface UniversalEventParticipant {
  id: string; participantType: string; customType: string | null; name: string;
  title: string | null; organization: string | null; bio: string | null;
  photoUrl: string | null; sortOrder: number;
}
/** The public average rating of an event (1 to 5, one decimal) and how many people answered. */
export interface PublicEventRating { average: number; count: number }
export interface PublicEventTestimonial {
  id: string; rating: number; comment: string; name: string | null;
  /** The organizer's short public reply, shown under the comment. */
  reply?: string | null;
}
export interface VenuePublicEntrance { id: string; name: string; description: string | null; type: "main" | "secondary" | "other"; isAccessible: boolean }
export interface VenuePublicParking { id: string; name: string; description: string | null; type: "surface" | "covered" | "basement" | "multilevel" | "valet" | "other"; totalSpaces: number; accessibleSpaces: number; evChargingSpaces: number }
export interface UniversalEventDetail extends Omit<UniversalEventListItem, "category" | "organizer"> {
  refundPolicy: string | null; terms: string | null;
  /** Hours before the start after which refunds can no longer be requested; null = no automatic cutoff. */
  refundCutoffHours?: number | null;
  /** Minimum age to attend (18 = "18+"); null = not stated. */
  ageLimit?: number | null;
  /** How many visitors marked the event "interested" (public count only). */
  interestedCount?: number;
  /** The average rating from people who went; null unless the organizer shows it and enough people answered. */
  rating?: PublicEventRating | null;
  /** "What people said": comments the organizer picked, with a first name and last initial. */
  testimonials?: PublicEventTestimonial[];
  /** Stamps to collect at the stalls and the offers they open; null when the organizer runs no Expo Pass. */
  expoPass?: { stampsNeeded: number; offers: Array<{ id: string; title: string; companyName: string | null }> } | null;
  seoTitle?: string | null; seoDescription?: string | null; seoImageUrl?: string | null;
  category: { id: string; name: string; slug: string; description: string | null } | null;
  organizer: { id: string; name: string; slug: string | null; logoUrl: string | null; description: string | null; website: string | null; city: string | null; state: string | null; country: string | null; publicEmail?: string | null; publicPhone?: string | null; verified?: boolean; followerCount?: number };
  /** Free-plan events show a small "Made with ExhibitTix" link. */
  madeWithBadge?: boolean;
  moduleEnablements: { moduleType: string; config: unknown }[];
  /** Organizer-managed venue; latitude/longitude are only set when the organizer pinned the venue on the map. */
  physicalVenue?: {
    id: string; name: string; address: string | null; city: string | null; state: string | null; postalCode: string | null; latitude: number | null; longitude: number | null;
    /** The venue's public ways in (no emergency or staff entrances). Absent on older responses. */
    entrances?: VenuePublicEntrance[];
    /** The venue's open parking areas. Absent on older responses. */
    parkingAreas?: VenuePublicParking[];
  } | null;
  /** "Getting there", in the organizer's words: the nearest metro or bus, and where to park. */
  transitInfo?: string | null;
  parkingInfo?: string | null;
}
