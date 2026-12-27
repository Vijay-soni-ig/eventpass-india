import { Fragment, lazy, Suspense, useEffect, useMemo, useRef } from "react";
import { EventCoverFallback } from "@/components/ui/event-cover-fallback";
import { useState } from "react";
import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";
import { BadgeCheck, Building2, Calendar, CalendarPlus, DoorOpen, ExternalLink, Languages, MapPin, Monitor, Radio, RotateCcw, Share2, SquareParking, Star, Tag, Ticket, TrainFront, UserCheck, Users } from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/error-state";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { usePublicEvent, usePublicEventParticipants, usePublicEventSessions, usePublicEventTickets } from "@/hooks/usePublicEvents";
import { getPublicEventPath } from "@/lib/publicUrls";
import { holdInView } from "@/lib/holdInView";
import { keepStallClear } from "@/components/floorplan/mapClear";
import { writeHere } from "@/lib/hereOnMap";
import { directionsUrl } from "@/components/venue/directionsUrl";
import { EventSocialProof } from "@/components/events/EventSocialProof";
import SeoHead from "@/components/SeoHead";
import StructuredData from "@/components/StructuredData";
import { downloadEventIcs } from "@/lib/calendar";
import { usePublicExhibition, usePublicFloorPlans } from "@/hooks/usePublicExhibitions";
import { WhatToExpect } from "@/components/exhibition/WhatToExpect";
import { EventScheduleSection } from "@/components/exhibition/EventScheduleSection";
import { mergeSchedule } from "@/lib/scheduleTimeline";
import { EventGallery } from "@/components/exhibition/EventGallery";
import { ExhibitorDirectory } from "@/components/exhibition/ExhibitorDirectory";
import { useMyRouteSync } from "@/hooks/useMyRouteSync";
import { EventGoodToKnow } from "@/components/events/EventGoodToKnow";
import { EventOrganizerCard } from "@/components/events/EventOrganizerCard";
import { LoadBoundary } from "@/components/LoadBoundary";
import { useOnline } from "@/lib/offlineMap";
import { isUnreachable, loadProblem } from "@/lib/apiClient";
import { hasPlace } from "@/components/floorplan/hallPlaces";
import { VisitorHallMap } from "@/components/floorplan/VisitorHallMap";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import { WhoShouldAttend } from "@/components/exhibition/WhoShouldAttend";
import { EventMoreLikeThis } from "@/components/events/EventMoreLikeThis";
import { EventCountdown } from "@/components/events/EventCountdown";
import { EventSectionNav, type EventSection } from "@/components/events/EventSectionNav";
import { EventTicketPicker, TicketOrderSummary } from "@/components/events/EventTicketPicker";
import { basketSummary, checkoutPath, ticketPrice } from "@/lib/eventTicketBasket";
import { clampBasket, type Basket } from "@/lib/ticketOrderLines";
import { trackPersonalizationInteraction } from "@/hooks/usePersonalization";
import { ApproxPrice } from "@/components/ui/approx-price";
import { formatPlace } from "@/lib/place";
import { gettingThereRows } from "@/lib/gettingThere";
import { ratingLabel } from "@/lib/socialProof";
import { ReportEventButton } from "@/components/events/ReportEventButton";
import { EventRatingCard } from "@/components/events/EventRatingCard";
import { EventTestimonials } from "@/components/events/EventTestimonials";
import { SaleAlertButton, SaleAlertReturn } from "@/components/events/SaleAlertButton";
import { ATTENDANCE_OPTIONS, eventPlaceLabel } from "@/lib/attendanceMode";
import { eventPhase, refundUntilLabel } from "@/lib/eventCountdown";
import { eventStage, saleOpensLabel, stageChipLabel, type EventStage } from "@/lib/eventStage";
import { useMyEventTickets } from "@/hooks/useMyEventTickets";

const HallCard = lazy(() => import("@/components/events/HallCard"));
const VenueLocationMap = lazy(() => import("@/components/venue/VenueLocationMap").then((m) => ({ default: m.VenueLocationMap })));

function dateRange(start: string | null, end: string | null) {
  if (!start) return "Date to be announced";
  const a = new Date(start).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
  if (!end || new Date(start).toDateString() === new Date(end).toDateString()) return a;
  return `${a} – ${new Date(end).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}`;
}
/** "10:00 AM – 6:00 PM", "From 10:00 AM", or "" when no time is set. */
function timeRange(start?: string | null, end?: string | null) {
  const label = (time: string) => {
    const [h, m] = time.split(":").map(Number);
    return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
  };
  if (!start) return "";
  return end ? `${label(start)} – ${label(end)}` : `From ${label(start)}`;
}

/** "Up to 2 days before", "Up to 6 hours before", or "Until it starts". */
function refundCutoffLabel(hours: number) {
  if (hours === 0) return "Until it starts";
  if (hours >= 48 && hours % 24 === 0) return `Up to ${hours / 24} days before`;
  return `Up to ${hours} hour${hours === 1 ? "" : "s"} before`;
}

// The hero's status chip, on the cover's dark scrim.
const STAGE_CHIP_CLASS: Record<EventStage, string> = {
  live: "bg-destructive text-destructive-foreground",
  few: "bg-warning text-brand-navy-deep",
  onsale: "bg-success-ink text-on-brand",
  soldout: "bg-card text-foreground",
  ended: "bg-card text-foreground",
  soon: "bg-primary text-primary-foreground",
  info: "",
};
// Outline buttons on the dark cover, as on the other navy surfaces (How exhibitions work).
const ON_COVER_BUTTON = "border-primary-foreground/30 text-on-brand hover:bg-primary-foreground/10 hover:text-on-brand";
// Tailwind needs whole class names: one column per fact on wide screens.
const GLANCE_LG_COLS: Record<number, string> = { 2: "lg:grid-cols-2", 3: "lg:grid-cols-3", 4: "lg:grid-cols-4", 5: "lg:grid-cols-5", 6: "lg:grid-cols-6" };

const PUBLIC_PARTICIPANT_MODULES = new Set(["PARTICIPANTS", "SPEAKERS", "SPONSORS", "VENDORS", "PARTNERS"]);
const participantLabels: Record<string, string> = { SPEAKER: "Speakers", SPONSOR: "Sponsors", VENDOR: "Vendors", PARTNER: "Partners", STAFF: "Team", CUSTOM: "Participants" };

export default function EventDetail() {
  const { id } = useParams<{ id: string }>();
  const [shareState, setShareState] = useState<"idle" | "copied" | "shared">("idle");
  const { data, isLoading, error, refetch } = usePublicEvent(id, true, true);
  // /api/public/events/:id only returns modules that are enabled (and no `enabled` flag).
  // Each participant module (Speakers, Sponsors...) shows its people on its own, not only with the general Participants one.
  const participantsEnabled = Boolean(data?.event.moduleEnablements.some(m => PUBLIC_PARTICIPANT_MODULES.has(m.moduleType)));
  // A finished event keeps its page, but nothing on it can be bought. The server decides what "finished" means.
  const ended = data?.ended ?? false;
  const ticketingEnabled = Boolean(data?.event.moduleEnablements.some(m => m.moduleType === "TICKETING")) && !ended;
  const participantsQuery = usePublicEventParticipants(id, {}, participantsEnabled);
  const isExhibition = Boolean(data?.linkedExhibitionId);
  const ticketsQuery = usePublicEventTickets(id, ticketingEnabled);
  const online = useOnline();
  // A signed-in visitor's own tickets for this event: the page greets a holder differently.
  const myTickets = useMyEventTickets(id);
  // An exhibition's own content (highlights, schedule, gallery, floor plan,
  // exhibitors, FAQ) lives on the linked Exhibition. This is the page every
  // card links to, so show it here instead of hiding it behind another page.
  const linkedExhibitionId = data?.linkedExhibitionId ?? undefined;
  const exhibitionQuery = usePublicExhibition(linkedExhibitionId, true);
  const floorPlansQuery = usePublicFloorPlans(linkedExhibitionId, true);
  const exhibition = exhibitionQuery.data;
  // The schedule: the event's published sessions, merged with an exhibition's own day entries. Sessions are
  // optional, so a failed load leaves the day entries alone instead of showing an error.
  const sessionsEnabled = Boolean(data?.event.moduleEnablements.some(m => m.moduleType === "SESSIONS"));
  const sessionsQuery = usePublicEventSessions(id, sessionsEnabled, true);
  const schedule = useMemo(() => mergeSchedule(exhibition?.schedules ?? [], sessionsQuery.data?.sessions ?? []), [exhibition?.schedules, sessionsQuery.data]);
  const publishedFloorPlans = floorPlansQuery.data ?? [];
  // A signed-in visitor's "My route" follows them to their phone; only events with a hall map have one.
  useMyRouteSync(publishedFloorPlans.length > 0 ? linkedExhibitionId : null);
  // "My route" on a ticket links to #hall-map; the map arrives after the page, so scroll once it is there.
  // Also decides whether the hall map is drawn at all (hasExhibitorOnMap below).
  const mapShown = publishedFloorPlans.some((plan) => plan.objects.some((object) => object.stall.exhibitor));
  useEffect(() => {
    if (mapShown && window.location.hash === "#hall-map") document.getElementById("hall-map")?.scrollIntoView({ block: "start" });
  }, [mapShown]);
  // Without this, a map that could not be loaded would look like an event that has none.
  const mapFailed = floorPlansQuery.isError && !floorPlansQuery.data;

  // "Find on map" from the exhibitor directory opens the visitor's hall map; stalls and applying are on /event/:id/exhibit.
  const [searchParams, setSearchParams] = useSearchParams();
  const [mapFocus, setMapFocus] = useState<{ stallId: string; token: number } | null>(null);
  // Tickets picked on this page, by ticket type id; checkout receives them in its link.
  const [pickedTickets, setPickedTickets] = useState<Basket>({});
  const findStallOnMap = (stallId: string) => {
    setMapFocus({ stallId, token: Date.now() });
    window.setTimeout(() => keepStallClear(document.getElementById("hall-map"), { from: "start" }), 50);
  };

  // A stall's own link (?stall=…, shared or scanned from an exhibitor's postcard) opens the map on it, once.
  const linkedStall = searchParams.get("stall");
  const linkedStallShown = mapShown && !!linkedStall && publishedFloorPlans.some((plan) => plan.objects.some((object) => object.stallId === linkedStall));
  const linkedStallMissing = !!linkedStall && floorPlansQuery.isSuccess && !linkedStallShown;
  useEffect(() => {
    if (!linkedStallShown || !linkedStall) return;
    findStallOnMap(linkedStall);
    return holdInView("hall-map", (map) => keepStallClear(map, { from: "start", behavior: "auto" }));
  }, [linkedStallShown, linkedStall]);
  useEffect(() => {
    if (linkedStallMissing) toast.info("That stall isn't on the hall map right now.");
  }, [linkedStallMissing]);

  // A "you are here" sign's link (?here=…, a stall or an entrance on the plan) puts the visitor there on the map, once.
  // An entrance gets a new id when the plan is changed and published again; the sign then falls back to the stall beside it (&near=).
  const signPlaces = [searchParams.get("here"), searchParams.get("near")];
  const scannedPlace = signPlaces.find((place) => !!place && publishedFloorPlans.some((plan) => hasPlace(plan, place)));
  const stopHolding = useRef<(() => void) | null>(null);
  const scannedPlaceShown = mapShown && !!scannedPlace;
  const scannedPlaceMissing = !!signPlaces[0] && floorPlansQuery.isSuccess && !scannedPlaceShown;
  useEffect(() => {
    if (!scannedPlaceShown || !scannedPlace || !linkedExhibitionId) return;
    writeHere(linkedExhibitionId, scannedPlace);
    findStallOnMap(scannedPlace);
    toast.info("You are on the map. Choose where to go for directions.");
    stopHolding.current = holdInView("hall-map");
    // Used up: a reload or coming back must not undo a place the visitor has chosen since.
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete("here");
      next.delete("near");
      return next;
    }, { replace: true });
  }, [scannedPlaceShown, scannedPlace, linkedExhibitionId, setSearchParams]);
  useEffect(() => () => stopHolding.current?.(), []);
  // Somebody who came for the map (its own link, a stall's or a sign's) is taken to the message that it did not load.
  const cameForMap = !!linkedStall || !!signPlaces[0] || window.location.hash === "#hall-map";
  useEffect(() => {
    if (mapFailed && cameForMap) document.getElementById("hall-map")?.scrollIntoView({ block: "start" });
  }, [mapFailed, cameForMap]);
  useEffect(() => {
    if (scannedPlaceMissing) toast.info("This sign's place isn't on the hall map right now.");
  }, [scannedPlaceMissing]);

  // Old links ended in /exhibit (or ?exhibit=1) to reach the exhibitor box; that is now its own page.
  const wantsExhibit = searchParams.has("exhibit");

  const viewedEventId = data?.event.id;
  useEffect(() => {
    if (!viewedEventId) return;
    void trackPersonalizationInteraction({ eventId: viewedEventId, type: "VIEW", metadata: { source: "event_detail" } });
  }, [viewedEventId]);

  if (isLoading) return <div className="min-h-screen"><Header /><main className="container mx-auto px-4 min-h-[calc(100dvh-10rem)] flex flex-col justify-center space-y-5"><Skeleton className="h-8 w-2/3" /><Skeleton className="aspect-[21/9] w-full" /><Skeleton className="h-32 w-full" /></main><Footer /></div>;

  // Losing the connection does not take away a page that is already open.
  const unreachable = !!error && isUnreachable(error);
  if (!data && unreachable) return <div className="min-h-screen"><Header /><main className="container mx-auto px-4 py-20"><ErrorState centered title="Could not load this event" description={loadProblem(error)} onRetry={() => refetch()} /></main><Footer /></div>;

  if ((error && !unreachable) || !data) return <div className="min-h-screen"><Header /><main className="container mx-auto px-4 py-20"><ErrorState centered title="Event not found" description="This event may no longer be public." onRetry={() => refetch()} /></main><Footer /></div>;

  if (wantsExhibit && data.linkedExhibitionId) return <Navigate to={`${getPublicEventPath(data.event.id)}/exhibit`} replace />;
  const { event } = data;
  const canonicalPath = getPublicEventPath(event.id);
  // One ticket list for every event, exhibitions included; "View tickets" opens the one ticket checkout.
  const showEventTickets = ticketingEnabled;
  const participants = participantsQuery.data?.participants ?? [];
  const participantGroups = participants.reduce<Record<string, typeof participants>>((groups, participant) => {
    const key = participantLabels[participant.participantType] ?? "Participants";
    (groups[key] ??= []).push(participant);
    return groups;
  }, {});
  const availableTickets = ticketsQuery.data?.ticketTypes.filter(ticket => !ticket.soldOut) ?? [];
  // Until the organizer can be paid, paid tickets are listed but not on sale; free ones still are.
  const paidNotOnSale = ticketsQuery.data?.paidTicketsOnSale === false;
  const notOnSale = (ticket: { price: number | string }) => paidNotOnSale && Number(ticket.price) > 0;
  const buyableTickets = availableTickets.filter(ticket => !notOnSale(ticket));
  const minTicket = buyableTickets.length ? Math.min(...buyableTickets.map(ticket => Number(ticket.price))) : null;
  const minTicketCurrency = buyableTickets[0]?.currency ?? "INR";
  const maxTicket = buyableTickets.length ? Math.max(...buyableTickets.map(ticket => Number(ticket.price))) : null;
  const catalog = ticketsQuery.data?.ticketTypes ?? [];
  // Only what can still be picked here: seated types are chosen at checkout.
  const basket = clampBasket(pickedTickets, buyableTickets.filter((ticket) => !ticket.seated));
  // Why there is nothing to say about tickets, so that a page opened without internet does not look busy for ever.
  const ticketsMissing = ticketsQuery.data ? null : !online ? "Tickets need internet" : ticketsQuery.isError ? "Tickets did not load" : null;
  const order = basketSummary(basket, catalog, ticketsQuery.data?.groupDiscounts);
  // With the list on the page, "Get tickets" goes to it; otherwise straight to checkout.
  const ticketsTarget = ticketsQuery.data ? "#tickets" : `/event/${event.id}/tickets`;
  const mapQuery = formatPlace(event.venue, event.city);
  const venuePin = event.physicalVenue;
  const pin = venuePin && venuePin.latitude != null && venuePin.longitude != null ? { latitude: venuePin.latitude, longitude: venuePin.longitude } : null;
  const mapUrl = event.attendanceMode === "ONLINE" ? null : pin ? directionsUrl(pin.latitude, pin.longitude) : mapQuery ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapQuery)}` : null;
  // "Getting there": the map when the venue is pinned, plus how to arrive (transport, parking, entrances).
  const gettingThere = event.attendanceMode === "ONLINE" ? [] : gettingThereRows({ transitInfo: event.transitInfo, parkingInfo: event.parkingInfo, parkingAreas: venuePin?.parkingAreas, entrances: venuePin?.entrances });
  const showGettingThere = event.attendanceMode !== "ONLINE" && (pin != null || gettingThere.length > 0);
  const venueAddress = [venuePin?.name ?? event.venue, venuePin?.address, venuePin?.city ?? event.city].filter(Boolean).join(", ");

  // Where the event stands for a visitor right now: drives the hero's chip and action card.
  const stage = eventStage({
    ended,
    phase: eventPhase(event, Date.now()).kind,
    ticketing: ticketingEnabled,
    tickets: ticketsQuery.data?.ticketTypes.map((ticket) => ({ soldOut: ticket.soldOut, lowStock: ticket.lowStock, buyable: !notOnSale(ticket) })),
    nextSaleStartsAt: ticketsQuery.data?.nextSaleStartsAt,
  });
  const salesOpen = ticketsQuery.data?.nextSaleStartsAt ? saleOpensLabel(ticketsQuery.data.nextSaleStartsAt, event.timezone) : undefined;
  const chipLabel = stageChipLabel(stage, salesOpen);
  const myTicketsPath = myTickets.length === 1 ? `/my-tickets/event/${myTickets[0].id}` : "/my-tickets";
  // The ticket pages' own words: one ticket is viewed (or shown at the door), several are "My tickets".
  const holderCta = myTickets.length !== 1 ? "My tickets" : stage === "live" ? "Show ticket" : "View ticket";
  const eventTime = timeRange(event.startTime, event.endTime) ? `${timeRange(event.startTime, event.endTime)} ${event.timezone === "Asia/Kolkata" ? "IST" : event.timezone}` : "";
  const attendanceLabel = event.attendanceMode && event.attendanceMode !== "IN_PERSON" ? ATTENDANCE_OPTIONS.find((option) => option.value === event.attendanceMode)?.label : undefined;
  const heroMeta = [event.category?.name ?? event.eventType, event.genre?.name, event.format?.name, attendanceLabel].filter((part): part is string => Boolean(part));
  const registrationOpen = !ended && event.moduleEnablements.some(m => m.moduleType === "REGISTRATION");
  const ticketsPath = ticketsTarget;
  // The first-screen action, by stage. Phones get the fixed bottom bar instead.
  type HeroAction = { testId: string; kicker: string; title: string; cta?: string; to: string; icon: ReactNode; outline?: boolean; note?: string; action?: ReactNode };
  const ticketIcon = <Ticket className="h-4 w-4" aria-hidden="true" />;
  // A ticket holder is greeted as one, before and after the event.
  const holderAction: HeroAction | null = myTickets.length > 0 ? {
    testId: "event-first-screen-going",
    kicker: ended ? "You were there" : "You're going",
    title: `${myTickets.length} ticket${myTickets.length === 1 ? "" : "s"}`,
    cta: holderCta,
    to: myTicketsPath,
    icon: ticketIcon,
    note: ended ? "Thanks for coming." : stage === "live" ? "Show this QR code at the entrance." : "Your QR code is on your ticket.",
  } : null;
  const heroAction: HeroAction | null = holderAction ?? (ended ? null
    : showEventTickets ? (
      stage === "soon" ? { testId: "event-first-screen-cta", kicker: "Tickets", title: `Sales open ${salesOpen}`, to: ticketsPath, icon: ticketIcon, action: <SaleAlertButton eventId={event.id} returnTo={canonicalPath} className="mt-4 w-full" />, note: "One email, the moment tickets go on sale." }
      : stage === "soldout" ? { testId: "event-first-screen-cta", kicker: "Tickets", title: "Sold out", cta: "See tickets", to: ticketsPath, icon: ticketIcon, outline: true, note: "Every ticket has been sold." }
      : minTicket !== null ? { testId: "event-first-screen-cta", kicker: "Tickets from", title: ticketPrice(minTicket, minTicketCurrency), cta: "Get tickets", to: ticketsPath, icon: ticketIcon, note: stage === "few" ? "Filling fast. Book soon." : stage === "live" ? "On today. Tickets are still on sale." : undefined }
      : { testId: "event-first-screen-cta", kicker: "Tickets", title: ticketsQuery.data ? "Not on sale yet" : ticketsMissing ?? "Checking tickets…", cta: "See tickets", to: ticketsPath, icon: ticketIcon, outline: true }
    )
    : registrationOpen ? { testId: "event-first-screen-register", kicker: "Registration", title: "Register to attend", cta: "Register", to: `/event/${event.id}/register`, icon: <Users className="h-4 w-4" aria-hidden="true" /> }
    : null);

  // At a glance: only the facts this event has.
  const glanceIcon = "h-3.5 w-3.5";
  const refundText = exhibition?.refundPolicy ?? event.refundPolicy;
  const glance: Array<{ label: string; icon: ReactNode; value: ReactNode; extra?: ReactNode }> = [
    { label: "When", icon: <Calendar className={glanceIcon} aria-hidden="true" />, value: dateRange(event.startDate, event.endDate), extra: eventTime || undefined },
    { label: "Where", icon: event.attendanceMode === "ONLINE" ? <Monitor className={glanceIcon} aria-hidden="true" /> : <MapPin className={glanceIcon} aria-hidden="true" />, value: eventPlaceLabel(event, "Venue TBA"), extra: mapUrl ? <a href={mapUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1 text-primary underline underline-offset-4">Open map<span className="sr-only"> (opens in a new tab)</span> <ExternalLink className="h-3 w-3" aria-hidden="true" /></a> : undefined },
    ...(showEventTickets ? [{ label: "Price", icon: <Tag className={glanceIcon} aria-hidden="true" />, value: ticketsMissing ? ticketsMissing : ticketsQuery.isLoading ? <Skeleton className="h-6 w-16" /> : minTicket !== null ? <>{minTicket === 0 ? (maxTicket ? `Free to ${ticketPrice(maxTicket, minTicketCurrency)}` : "Free") : `From ${ticketPrice(minTicket, minTicketCurrency)}`}{minTicketCurrency === "INR" && minTicket > 0 && <ApproxPrice inr={minTicket} />}</> : stage === "soldout" ? "Sold out" : salesOpen ? `Sales open ${salesOpen}` : "Not on sale yet" }] : []),
    ...(event.languages && event.languages.length > 0 ? [{ label: "Language", icon: <Languages className={glanceIcon} aria-hidden="true" />, value: event.languages.map((language) => language.name).join(", ") }] : []),
    ...(event.ageLimit ? [{ label: "Age", icon: <UserCheck className={glanceIcon} aria-hidden="true" />, value: `${event.ageLimit}+`, extra: `${event.ageLimit} years and over` }] : []),
    ...(event.refundCutoffHours != null ? [{ label: "Refunds", icon: <RotateCcw className={glanceIcon} aria-hidden="true" />, value: refundUntilLabel(event, event.refundCutoffHours) ?? refundCutoffLabel(event.refundCutoffHours), extra: refundText ? <a href="#good-to-know" className="inline-flex min-h-11 items-center text-primary underline underline-offset-4">Refund policy</a> : undefined }]
      : refundText ? [{ label: "Refunds", icon: <RotateCcw className={glanceIcon} aria-hidden="true" />, value: <a href="#good-to-know" className="inline-flex min-h-11 items-center text-primary underline underline-offset-4">See the policy</a> }] : []),
  ];

  // The section tabs, in page order. A section that renders nothing is left out by the nav itself.
  const hasSchedule = schedule.length > 0;
  const sections: EventSection[] = [
    { id: "overview", label: "About" },
    ...(event.testimonials?.length ? [{ id: "reviews", label: "Reviews" }] : []),
    ...(showEventTickets ? [{ id: "tickets", label: "Tickets" }] : []),
    ...(showEventTickets && !ended && ticketsQuery.data?.ticketTypes.some((ticket) => ticket.seated) ? [{ id: "hall", label: "Seats" }] : []),
    ...(hasSchedule ? [{ id: "schedule", label: "Schedule" }] : []),
    ...(exhibition ? [{ id: "gallery", label: "Photos" }] : []),
    ...(participantsEnabled ? [{ id: "participants", label: participantGroups.Speakers && Object.keys(participantGroups).length === 1 ? "Speakers" : "Participants" }] : []),
    ...(showGettingThere ? [{ id: "venue", label: "Venue" }] : []),
    ...(exhibition ? [{ id: "exhibitors", label: "Exhibitors" }] : []),
    // Refunds, FAQ and terms: what a visitor checks before paying, in one section.
    { id: "good-to-know", label: "Good to know" },
  ];
  const hasPhotos = (exhibition?.media?.length ?? 0) > 0;

  // This page's address without the stall or sign it may have been opened on: sharing and the calendar are about the event.
  const eventUrl = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete("stall");
    url.searchParams.delete("here");
    url.searchParams.delete("near");
    return url.toString();
  };
  const shareEvent = async () => {
    const shareData = { title: event.title, text: `Check out ${event.title}`, url: eventUrl() };
    try {
      if (navigator.share) {
        await navigator.share(shareData);
        setShareState("shared");
      } else {
        await navigator.clipboard.writeText(shareData.url);
        setShareState("copied");
      }
    } catch {
      setShareState("idle");
    }
  };

  const addToCalendar = () => downloadEventIcs({ id: event.id, title: event.title, venue: event.venue, city: event.city, startDate: event.startDate, endDate: event.endDate, startTime: event.startTime, endTime: event.endTime, timezone: event.timezone, url: eventUrl() });

  // Wide screens: one card beside the page that books. It shows the price until tickets are picked, then the
  // order and the way to checkout. Phones get the same job from the bar at the bottom of the screen.
  // The refund date is in the facts strip, so it is not repeated here.
  const fromPrice = ticketsMissing ? ticketsMissing : ticketsQuery.isLoading ? <Skeleton className="h-8 w-20" />
    : minTicket !== null ? <>{ticketPrice(minTicket, minTicketCurrency)}{minTicketCurrency === "INR" && <ApproxPrice inr={minTicket} />}</>
    : stage === "soldout" ? "Sold out" : salesOpen ? `Sales open ${salesOpen}` : "Not on sale yet";
  const bookingCard = !ended && ((showEventTickets && !ticketsQuery.isError) || registrationOpen || myTickets.length > 0) ? (
    <Card className="shadow-lg" data-testid="event-booking-card">
      <h2 className="sr-only">Book</h2>
      <CardContent className="space-y-4 p-5">
        {myTickets.length > 0 && (
          <div className="rounded-xl border border-success/30 bg-success/5 p-4">
            <p className="text-xs font-medium text-success-ink">You're going</p>
            <p className="font-display text-lg font-semibold">{myTickets.length} ticket{myTickets.length === 1 ? "" : "s"}</p>
            <Button asChild variant="outline" className="mt-3 w-full gap-2"><Link to={myTicketsPath}>{ticketIcon}{holderCta}</Link></Button>
          </div>
        )}
        {showEventTickets && !ticketsQuery.isError && (order.quantity > 0
          ? <TicketOrderSummary eventId={event.id} tickets={catalog} groupDiscounts={ticketsQuery.data?.groupDiscounts} basket={basket} title="Your order" className="" />
          : <>
            <div>
              <p className="text-xs text-muted-foreground">{minTicket !== null ? "Tickets from" : "Tickets"}</p>
              <div className="font-display text-2xl font-semibold" data-testid="event-from-price">{fromPrice}</div>
            </div>
            {stage === "soon"
              ? <SaleAlertButton eventId={event.id} returnTo={canonicalPath} className="w-full" variant={myTickets.length > 0 ? "outline" : "default"} />
              : <Button className="w-full gap-2" variant={myTickets.length > 0 ? "outline" : "default"} asChild><Link to={`/event/${event.id}/tickets`}>{ticketIcon}{buyableTickets.length === 0 && !ticketsQuery.isLoading ? "View ticket options" : "View tickets"}</Link></Button>}
          </>)}
        {registrationOpen && <Button variant={ticketingEnabled ? "outline" : "default"} asChild className="w-full gap-2"><Link to={`/event/${event.id}/register`}><Users className="h-4 w-4" aria-hidden="true" />Register</Link></Button>}
      </CardContent>
    </Card>
  ) : null;
  const showAside = Boolean(bookingCard);
  const hasExhibitorOnMap = mapShown;
  const allStalls = publishedFloorPlans.length > 0 ? publishedFloorPlans.flatMap((plan) => plan.objects.map((object) => object.stall)) : exhibition?.stalls ?? [];
  const stallsAvailable = allStalls.filter((stall) => stall.status === "available").length;

  const seoDescription = event.seoDescription?.trim() || event.description?.trim() || `${event.title} on ExhibitTix. Discover event details, dates, venue, organizer information and ticket availability.`;
  const canonicalUrl = `https://exhibittix.com${canonicalPath}`;
  // In person: the venue. Online: a virtual location (the event page). Hybrid: both.
  const structuredPlace = event.attendanceMode !== "ONLINE" && (event.venue || event.city) ? {
    "@type": "Place",
    name: event.venue || event.city || "Event venue",
    address: event.city ? { "@type": "PostalAddress", addressLocality: event.city, addressCountry: "IN" } : undefined,
  } : undefined;
  const structuredVirtual = event.attendanceMode && event.attendanceMode !== "IN_PERSON" ? { "@type": "VirtualLocation", url: canonicalUrl } : undefined;
  const structuredLocation = structuredPlace && structuredVirtual ? [structuredPlace, structuredVirtual] : structuredPlace ?? structuredVirtual;
  const rating = ratingLabel(event.rating);
  const eventStructuredData = {
    "@context": "https://schema.org",
    "@type": "Event",
    name: event.title,
    description: seoDescription,
    url: canonicalUrl,
    startDate: event.startDate ?? undefined,
    endDate: event.endDate ?? undefined,
    image: event.coverImageUrl ? [event.coverImageUrl] : undefined,
    eventAttendanceMode: `https://schema.org/${{ IN_PERSON: "Offline", ONLINE: "Online", HYBRID: "Mixed" }[event.attendanceMode ?? "IN_PERSON"]}EventAttendanceMode`,
    location: structuredLocation,
    organizer: {
      "@type": "Organization",
      name: event.organizer.name,
      url: event.organizer.slug ? `https://exhibittix.com/organizers/${encodeURIComponent(event.organizer.slug)}` : undefined,
    },
    aggregateRating: event.rating ? { "@type": "AggregateRating", ratingValue: event.rating.average, ratingCount: event.rating.count, bestRating: 5, worstRating: 1 } : undefined,
    // The comments shown under "What people said", as reviews: the same words, stars and short name visitors see.
    review: event.testimonials?.length
      ? event.testimonials.map((item) => ({
          "@type": "Review",
          reviewRating: { "@type": "Rating", ratingValue: item.rating, bestRating: 5, worstRating: 1 },
          author: { "@type": "Person", name: item.name ?? "Attendee" },
          reviewBody: item.comment,
        }))
      : undefined,
  };
  // Home > Events > City > Category > this event. City and category are left out when the event has none.
  const crumbs: Array<{ name: string; to: string }> = [
    { name: "Home", to: "/" },
    { name: "Events", to: "/events" },
    ...(event.city ? [{ name: event.city, to: `/events?city=${encodeURIComponent(event.city)}` }] : []),
    ...(event.category?.id ? [{ name: event.category.name, to: `/events?categoryId=${encodeURIComponent(event.category.id)}` }] : []),
  ];
  const breadcrumbStructuredData = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      ...crumbs.map((crumb, index) => ({ "@type": "ListItem", position: index + 1, name: crumb.name, item: `https://exhibittix.com${crumb.to}` })),
      { "@type": "ListItem", position: crumbs.length + 1, name: event.title, item: canonicalUrl },
    ],
  };

  return <div className="min-h-screen bg-background">
    <SeoHead
      title={`${event.seoTitle?.trim() || event.title} | ExhibitTix`}
      description={seoDescription.slice(0, 160)}
      canonicalUrl={canonicalPath}
      ogTitle={event.title}
      ogDescription={seoDescription.slice(0, 160)}
      ogImage={event.seoImageUrl?.trim() || event.coverImageUrl || undefined}
      ogType="event"
    />
    <StructuredData id="event-details" data={eventStructuredData} />
    <StructuredData id="event-breadcrumb" data={breadcrumbStructuredData} />
    <Header />
    <main>
      {stage === "soon" && <SaleAlertReturn eventId={event.id} salesAhead />}
      <section className="bg-secondary/30 py-3"><div className="container mx-auto px-4">
        <Breadcrumb className="min-w-0">
          <BreadcrumbList className="min-h-11 flex-nowrap">
            {crumbs.map((crumb, index) => (
              <Fragment key={crumb.to}>
                <BreadcrumbItem className={index < crumbs.length - 1 ? "hidden shrink-0 sm:inline-flex" : "min-w-0"}><BreadcrumbLink asChild><Link to={crumb.to} className="inline-flex min-h-11 items-center"><span className="truncate">{crumb.name}</span></Link></BreadcrumbLink></BreadcrumbItem>
                <BreadcrumbSeparator className="hidden sm:block" />
              </Fragment>
            ))}
            <BreadcrumbItem className="hidden min-w-0 sm:inline-flex"><BreadcrumbPage className="truncate">{event.title}</BreadcrumbPage></BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
      </div></section>

      {/* Hero: the cover, full width, with what a visitor needs to decide laid over it. */}
      <section className="relative isolate overflow-hidden bg-brand-navy-deep" data-testid="event-hero">
        <div className="absolute inset-0 -z-10">{event.coverImageUrl ? <img src={event.coverImageUrl} alt={`${event.title} cover image`} className="h-full w-full object-cover" decoding="async" /> : <EventCoverFallback type={event.eventType} category={event.category?.name} iconClassName="h-14 w-14" />}</div>
        <div className="absolute inset-0 -z-10 bg-gradient-to-t from-brand-navy-deep via-brand-navy-deep/75 to-brand-navy-deep/25" aria-hidden="true" />
        <div className="container mx-auto flex min-h-[26rem] flex-col justify-end gap-8 px-4 pb-24 pt-16 md:min-h-[30rem] lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 max-w-3xl text-on-brand">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
              {chipLabel && <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${STAGE_CHIP_CLASS[stage]}`} data-testid="event-stage-chip">{stage === "live" && <Radio className="h-3.5 w-3.5" aria-hidden="true" />}{chipLabel}</span>}
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-on-brand/85">
                {heroMeta.map((part, index) => <Fragment key={index}>{index > 0 && <span aria-hidden="true">·</span>}<span>{part}</span></Fragment>)}
              </span>
            </div>
            <h1 className="mt-4 font-display text-3xl font-semibold leading-tight sm:text-4xl lg:text-5xl">{event.title}</h1>
            <p className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-on-brand/90">
              <span className="inline-flex items-center gap-2"><Calendar className="h-4 w-4 shrink-0" aria-hidden="true" />{dateRange(event.startDate, event.endDate)}{eventTime && <span className="text-on-brand/75">· {eventTime}</span>}</span>
              <span className="inline-flex items-center gap-2">{event.attendanceMode === "ONLINE" ? <Monitor className="h-4 w-4 shrink-0" aria-hidden="true" /> : <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />}{eventPlaceLabel(event, "Venue TBA")}</span>
              {rating && <span className="inline-flex items-center gap-2" data-testid="event-rating-summary"><Star className="h-4 w-4 shrink-0 fill-warning text-warning" aria-hidden="true" /><span className="sr-only">{rating.spoken}</span><span aria-hidden="true"><span className="font-medium text-on-brand">{rating.average}</span> <span className="text-on-brand/75">· {rating.count}</span></span></span>}
            </p>
            <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-on-brand/80">
              <Building2 className="h-4 w-4 shrink-0" aria-hidden="true" />Organized by <span className="font-medium text-on-brand">{event.organizer.name}</span>
              {event.organizer.verified && <span className="inline-flex items-center gap-1 font-medium text-on-brand" data-testid="organizer-verified"><BadgeCheck className="h-4 w-4" aria-hidden="true" />Verified organizer</span>}
            </p>
            <div className="mt-6 text-on-brand/85">
              <EventSocialProof
                eventId={event.id}
                interestedCount={event.interestedCount ?? 0}
                linkedExhibitionId={data.linkedExhibitionId}
                returnTo={canonicalPath}
                buttonClassName={ON_COVER_BUTTON}
                actions={<>
                  <Button type="button" variant="outline" className={`gap-2 ${ON_COVER_BUTTON}`} onClick={shareEvent}><Share2 className="h-4 w-4" aria-hidden="true" />{shareState === "copied" ? "Link copied" : shareState === "shared" ? "Shared" : "Share"}</Button>
                  {!ended && event.startDate && <Button type="button" variant="outline" className={`gap-2 ${ON_COVER_BUTTON}`} onClick={addToCalendar}><CalendarPlus className="h-4 w-4" aria-hidden="true" />Add to calendar</Button>}
                </>}
                lead={!ended ? <EventCountdown startDate={event.startDate} endDate={event.endDate} startTime={event.startTime} endTime={event.endTime} timezone={event.timezone} /> : undefined}
              />
            </div>
          </div>
          {heroAction && <div className="hidden w-full max-w-sm shrink-0 rounded-2xl bg-card p-5 text-card-foreground shadow-xl lg:block" data-testid={heroAction.testId}>
            <p className="text-xs font-medium text-muted-foreground">{heroAction.kicker}</p>
            <p className="mt-1 font-display text-2xl font-semibold">{heroAction.title}</p>
            {heroAction.action}
            {heroAction.cta && <Button asChild variant={heroAction.outline ? "outline" : "default"} className="mt-4 w-full gap-2">{heroAction.to.startsWith("#") ? <a href={heroAction.to}>{heroAction.icon}{heroAction.cta}</a> : <Link to={heroAction.to}>{heroAction.icon}{heroAction.cta}</Link>}</Button>}
            {heroAction.note && <p className={`mt-3 text-xs ${stage === "few" ? "font-medium text-warning-ink" : "text-muted-foreground"}`}>{heroAction.note}</p>}
          </div>}
        </div>
      </section>

      {/* At a glance: the facts that decide a visit, overlapping the bottom of the hero. */}
      <div className="container relative z-10 mx-auto -mt-14 px-4">
        <dl className={`grid grid-cols-2 gap-x-6 gap-y-5 rounded-2xl border bg-card p-5 shadow-lg sm:grid-cols-3 md:p-6 ${GLANCE_LG_COLS[glance.length] ?? "lg:grid-cols-6"}`} data-testid="event-glance">
          {glance.map((cell) => <div key={cell.label} className="min-w-0">
            <dt className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">{cell.icon}{cell.label}</dt>
            <dd className="mt-1 font-semibold text-foreground">{cell.value}</dd>
            {cell.extra && <dd className="text-sm text-muted-foreground">{cell.extra}</dd>}
          </div>)}
        </dl>
      </div>

      <EventSectionNav sections={sections} action={showEventTickets && !ended && stage !== "soldout" ? <Button asChild size="sm" className="gap-2">{ticketsPath.startsWith("#") ? <a href={ticketsPath}>{ticketIcon}Get tickets</a> : <Link to={ticketsPath}>{ticketIcon}Get tickets</Link>}</Button> : undefined} />

      <section className="container mx-auto px-4 pb-12 pt-6">
        {/* Happening now: what a visitor at or on the way to the event needs first. */}
        {stage === "live" && (
          <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-destructive/25 bg-destructive/5 p-5" data-testid="event-live-band">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-sm font-medium text-destructive-ink"><Radio className="h-4 w-4" aria-hidden="true" />On today</p>
              <h2 className="mt-1 font-display text-xl font-semibold">{eventTime ? `Open ${eventTime}` : "Open today"}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{eventPlaceLabel(event, "Venue TBA")}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {hasSchedule && <Button asChild className="gap-2"><a href="#schedule"><Calendar className="h-4 w-4" aria-hidden="true" />Today's schedule</a></Button>}
              {mapUrl && <Button asChild variant="outline" className="gap-2"><a href={mapUrl} target="_blank" rel="noreferrer"><MapPin className="h-4 w-4" aria-hidden="true" />Get directions<span className="sr-only"> (opens in a new tab)</span></a></Button>}
            </div>
          </div>
        )}
        {/* Over: say so plainly, and point to what is still worth seeing. */}
        {ended && (
          <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border bg-card p-5 md:p-6" data-testid="event-ended-notice">
            <div className="min-w-0">
              <h2 className="font-display text-xl font-semibold">This event has ended</h2>
              <p className="mt-1 text-sm text-muted-foreground">Tickets and registration are closed. You can still read the details below.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {hasPhotos && <Button asChild variant="outline"><a href="#gallery">See photos</a></Button>}
              <Button asChild><Link to="/events">Browse upcoming events</Link></Button>
            </div>
          </div>
        )}
        <div className="grid gap-8 lg:grid-cols-3">
          <div className={`space-y-8 ${showAside ? "lg:col-span-2" : "lg:col-span-3"}`}>
            {ended && <EventRatingCard eventId={event.id} ended organizerName={event.organizer.name} />}
            <Card id="overview" className="scroll-mt-44 short:scroll-mt-4"><CardHeader><CardTitle as="h2">About this event</CardTitle></CardHeader><CardContent><p className="whitespace-pre-wrap text-muted-foreground leading-7">{event.description || "More event information will be available soon."}</p></CardContent></Card>
            <EventTestimonials testimonials={event.testimonials} organizerName={event.organizer.name} returnTo={canonicalPath} />

            <div id="tickets" className="scroll-mt-44 short:scroll-mt-4 empty:hidden">
            {showEventTickets && !ticketsMissing && ticketsQuery.isLoading && <Card><CardHeader><CardTitle as="h2">Tickets</CardTitle></CardHeader><CardContent><div className="space-y-3"><Skeleton className="h-16" /><Skeleton className="h-16" /></div></CardContent></Card>}
            {showEventTickets && ticketsMissing && <Card><CardHeader><CardTitle as="h2">Tickets</CardTitle></CardHeader><CardContent><ErrorState title="Tickets temporarily unavailable" description={online ? "We couldn’t load ticket availability. Please try again." : "There is no internet right now. Tickets show here once you are back online."} onRetry={() => ticketsQuery.refetch()} /></CardContent></Card>}
            {showEventTickets && ticketsQuery.data && <Card>
              <CardHeader><CardTitle as="h2">Tickets</CardTitle></CardHeader>
              <CardContent className="space-y-4">
                {ticketsQuery.data.ticketTypes.length === 0
                  ? <p className="text-sm text-muted-foreground">{ticketsQuery.data.nextSaleStartsAt ? `Sales open ${saleOpensLabel(ticketsQuery.data.nextSaleStartsAt, event.timezone)}.` : "Ticket sales are not available yet."}</p>
                  : <EventTicketPicker eventId={event.id} tickets={ticketsQuery.data.ticketTypes} groupDiscounts={ticketsQuery.data.groupDiscounts} paidNotOnSale={paidNotOnSale} basket={basket} onChange={setPickedTickets} summaryClassName="lg:hidden" />}
              </CardContent>
            </Card>}
            </div>
            {showEventTickets && !ended && ticketsQuery.data?.ticketTypes.some((ticket) => ticket.seated) && (
              <div id="hall" className="scroll-mt-44 short:scroll-mt-4 empty:hidden">
                <LoadBoundary fallback={null}><Suspense fallback={<Skeleton className="h-96 w-full rounded-xl" />}>
                  <HallCard eventId={event.id} tickets={ticketsQuery.data.ticketTypes.filter((ticket) => ticket.seated)} paidNotOnSale={paidNotOnSale} />
                </Suspense></LoadBoundary>
              </div>
            )}

            {exhibition && <>
              <div className="rounded-xl border bg-card p-6 empty:hidden"><WhatToExpect highlights={exhibition.highlights} /></div>
              <div className="rounded-xl border bg-card p-6 empty:hidden"><WhoShouldAttend audiences={exhibition.audiences} /></div>
            </>}
            <div id="schedule" className="scroll-mt-44 short:scroll-mt-4 rounded-xl border bg-card p-6 empty:hidden"><EventScheduleSection schedule={schedule} timezone={event.timezone} eventId={event.id} /></div>
            {exhibition && <>
              <div id="gallery" className="scroll-mt-44 short:scroll-mt-4 rounded-xl border bg-card p-6 empty:hidden"><EventGallery media={exhibition.media} exhibitionName={exhibition.name} /></div>
            </>}

            <div id="participants" className="scroll-mt-44 short:scroll-mt-4 empty:hidden">
            {participantsEnabled && participantsQuery.isLoading && <Card><CardHeader><CardTitle as="h2">Event participants</CardTitle></CardHeader><CardContent><div className="grid sm:grid-cols-2 gap-3"><Skeleton className="h-20" /><Skeleton className="h-20" /></div></CardContent></Card>}
            {participantsEnabled && participantsQuery.isError && <Card><CardHeader><CardTitle as="h2">Event participants</CardTitle></CardHeader><CardContent><ErrorState title="Participants temporarily unavailable" description="We couldn’t load event participants. Please try again." onRetry={() => participantsQuery.refetch()} /></CardContent></Card>}
            {participantsEnabled && !participantsQuery.isLoading && !participantsQuery.isError && participantsQuery.data && participants.length === 0 && <Card><CardHeader><CardTitle as="h2">Event participants</CardTitle></CardHeader><CardContent><p className="text-sm text-muted-foreground">No participants have been announced yet.</p></CardContent></Card>}
            {participantsEnabled && !participantsQuery.isLoading && !participantsQuery.isError && participants.length > 0 && <Card><CardHeader><CardTitle as="h2">Event participants</CardTitle></CardHeader><CardContent className="space-y-7">{Object.entries(participantGroups).map(([group, items]) => <section key={group}><h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">{group}</h3><div className="grid sm:grid-cols-2 gap-4">{items.map(participant => <Link key={participant.id} to={`${getPublicEventPath(event.id)}/participants/${participant.id}`} className="flex gap-3 rounded-xl border p-4 transition-colors hover:bg-muted/50">{participant.photoUrl ? <img src={participant.photoUrl} alt="" className="h-14 w-14 rounded-lg object-cover shrink-0" /> : <div className="h-14 w-14 rounded-lg bg-muted flex items-center justify-center shrink-0"><Users className="w-5 h-5 text-muted-foreground" /></div>}<div className="min-w-0"><p className="font-semibold truncate">{participant.name}</p>{(participant.title || participant.organization) && <p className="text-sm text-muted-foreground">{[participant.title, participant.organization].filter(Boolean).join(" · ")}</p>}{participant.bio && <p className="mt-1 text-sm text-muted-foreground line-clamp-3">{participant.bio}</p>}</div></Link>)}</div></section>)}</CardContent></Card>}
            </div>

            {showGettingThere && (
              <Card id="venue" className="scroll-mt-44 short:scroll-mt-4">
                <CardHeader><CardTitle as="h2">Getting there</CardTitle></CardHeader>
                <CardContent className="space-y-4">
                  {pin && <LoadBoundary fallback={null}><Suspense fallback={<Skeleton className="h-64 w-full rounded-xl" />}>
                    <VenueLocationMap latitude={pin.latitude} longitude={pin.longitude} label={venuePin?.name ?? event.venue ?? "the venue"} />
                  </Suspense></LoadBoundary>}
                  {venueAddress && <p className="text-sm text-muted-foreground">{venueAddress}</p>}
                  {gettingThere.length > 0 && <dl className="grid gap-x-6 gap-y-5 sm:grid-cols-2" data-testid="getting-there">
                    {gettingThere.map((row) => <div key={row.key} className="min-w-0">
                      <dt className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">{row.key === "transit" ? <TrainFront className={glanceIcon} aria-hidden="true" /> : row.key === "parking" ? <SquareParking className={glanceIcon} aria-hidden="true" /> : <DoorOpen className={glanceIcon} aria-hidden="true" />}{row.label}</dt>
                      {row.lines.map((line, index) => <Fragment key={index}>
                        <dd className="mt-1 whitespace-pre-line break-words text-sm">{line.text}</dd>
                        {line.note && <dd className="break-words text-sm text-muted-foreground">{line.note}</dd>}
                      </Fragment>)}
                    </div>)}
                  </dl>}
                  {mapUrl && <Button variant="outline" asChild className="gap-2"><a href={mapUrl} target="_blank" rel="noreferrer"><MapPin className="h-4 w-4" aria-hidden="true" />Get directions<span className="sr-only"> (opens in a new tab)</span></a></Button>}
                </CardContent>
              </Card>
            )}




            {linkedExhibitionId && <div id="exhibitors" className="scroll-mt-44 short:scroll-mt-4 space-y-4 empty:hidden">
              <ExhibitorDirectory exhibitionId={linkedExhibitionId} onFindStall={publishedFloorPlans.length > 0 ? findStallOnMap : undefined} />
              {/* Who is where: the visitor's map has exhibitors on it, not stall prices (those are on the exhibit page). */}
              {hasExhibitorOnMap && <VisitorHallMap floorPlans={publishedFloorPlans} focus={mapFocus} onFindStall={findStallOnMap} exhibitionId={linkedExhibitionId} eventId={event.id} schedule={schedule} timeZone={event.timezone} />}
              {mapFailed && <div id="hall-map" className="scroll-mt-44 short:scroll-mt-4 rounded-xl border bg-card"><ErrorState title="Could not load the hall map" description={loadProblem(floorPlansQuery.error)} onRetry={() => void floorPlansQuery.refetch()} /></div>}
            </div>}

            <EventGoodToKnow refundPolicy={refundText} faqs={exhibition?.faqs} terms={exhibition?.terms ?? event.terms} />

            <EventOrganizerCard organizer={event.organizer} returnTo={canonicalPath} />
            <div className="flex justify-center lg:justify-start"><ReportEventButton eventId={event.id} returnTo={canonicalPath} /></div>
          </div>

          {showAside && <aside className="hidden lg:sticky lg:top-48 lg:block lg:self-start">{bookingCard}</aside>}
        </div>
      </section>
      {/* Below the page: want more, then (exhibitions) the band for exhibitors. On phones the bottom bar sits over the end, so the end makes room for it. */}
      <div className={(ticketingEnabled && !ticketsQuery.isError) || myTickets.length > 0 ? "pb-24 lg:pb-0" : undefined}>
        <EventMoreLikeThis event={event} />
        {/* For exhibitors: one band at the very end; stalls and applying are on their own page. */}
        {isExhibition && !ended && (
          <section className="gradient-hero text-on-brand" data-testid="event-exhibit-band">
            <div className="container mx-auto flex flex-wrap items-center justify-between gap-5 px-4 py-10">
              <div className="min-w-0">
                <h2 className="font-display text-2xl font-semibold">{stallsAvailable > 0 ? `Exhibiting? ${stallsAvailable} stall${stallsAvailable === 1 ? " is" : "s are"} still available` : "Exhibiting at this event?"}</h2>
                <p className="mt-1 text-on-brand/80">See the hall map and apply. Once the organizer approves you, pick your stall and pay.</p>
              </div>
              <Button asChild variant="hero" size="lg" className="gap-2"><Link to={`${canonicalPath}/exhibit`}><Building2 className="h-4 w-4" aria-hidden="true" />See stalls and apply</Link></Button>
            </div>
          </section>
        )}
        {event.madeWithBadge && (
          <p className="py-6 text-center text-xs text-muted-foreground" data-testid="made-with-badge">
            <Link to="/pricing?utm_source=made_with_badge" className="underline-offset-4 hover:text-foreground hover:underline">
              Made with ExhibitTix · Run your own event free
            </Link>
          </p>
        )}
      </div>
      {/* Phones: the booking card's job, kept reachable at the bottom of the screen. */}
      {((ticketingEnabled && !ticketsQuery.isError) || myTickets.length > 0) && (
        <div
          data-testid="event-mobile-bar"
          className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/95 px-4 pt-3 shadow-lg backdrop-blur-md lg:hidden"
          style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
        >
          {order.quantity === 0 && myTickets.length > 0 ? (
            <div className="flex items-center gap-3">
              <div className="shrink-0 leading-tight">
                <p className="text-xs text-muted-foreground">{ended ? "You were there" : "You're going"}</p>
                <p className="font-display text-lg font-semibold">{myTickets.length} ticket{myTickets.length === 1 ? "" : "s"}</p>
              </div>
              <Button className="flex-1 gap-2" size="lg" asChild>
                <Link to={myTicketsPath}><Ticket className="w-4 h-4" aria-hidden="true" />{holderCta}</Link>
              </Button>
            </div>
          ) : order.quantity > 0 ? (
            <div className="flex items-center gap-3" role="region" aria-label="Your order">
              <div className="shrink-0 leading-tight" aria-live="polite">
                <p className="text-xs text-muted-foreground">{order.quantity} ticket{order.quantity === 1 ? "" : "s"}</p>
                <p className="font-display text-lg font-semibold">{ticketPrice(order.total, minTicketCurrency)}</p>
              </div>
              <Button className="flex-1 gap-2" size="lg" asChild>
                <Link to={checkoutPath(event.id, basket)}><Ticket className="w-4 h-4" aria-hidden="true" />Continue</Link>
              </Button>
            </div>
          ) : stage === "soon" ? (
            <div className="flex items-center gap-3">
              <div className="shrink-0 leading-tight">
                <p className="text-xs text-muted-foreground">Sales open</p>
                <p className="font-display text-lg font-semibold">{salesOpen}</p>
              </div>
              <SaleAlertButton eventId={event.id} returnTo={canonicalPath} size="lg" className="flex-1" compact />
            </div>
          ) : (
            <div className="flex items-center gap-3">
              {minTicket !== null && (
                <div className="shrink-0 leading-tight">
                  <p className="text-xs text-muted-foreground">From</p>
                  <p className="font-display text-lg font-semibold">{ticketPrice(minTicket, minTicketCurrency)}</p>
                </div>
              )}
              <Button className="flex-1 gap-2" size="lg" asChild>
                {ticketsTarget.startsWith("#")
                  ? <a href={ticketsTarget}><Ticket className="w-4 h-4" aria-hidden="true" />{buyableTickets.length === 0 ? "View ticket options" : "Get tickets"}</a>
                  : <Link to={ticketsTarget}><Ticket className="w-4 h-4" aria-hidden="true" />{buyableTickets.length === 0 && !ticketsQuery.isLoading ? "View ticket options" : "Get tickets"}</Link>}
              </Button>
            </div>
          )}
        </div>
      )}
    </main>
    <Footer />
  </div>;
}
