import { Fragment, lazy, Suspense, useEffect } from "react";
import { EventCoverFallback } from "@/components/ui/event-cover-fallback";
import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { BadgeCheck, Building2, Calendar, CalendarPlus, ExternalLink, Languages, MapPin, Monitor, Radio, RotateCcw, Share2, Tag, Ticket, UserCheck, Users } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/error-state";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { usePublicEvent, usePublicEventParticipants, usePublicEventTickets } from "@/hooks/usePublicEvents";
import { getPublicEventPath } from "@/lib/publicUrls";
import { directionsUrl } from "@/components/venue/directionsUrl";
import { EventSocialProof } from "@/components/events/EventSocialProof";
import { FollowButton } from "@/components/organizer/FollowButton";
import { followerCountLabel } from "@/lib/socialProof";
import SeoHead from "@/components/SeoHead";
import StructuredData from "@/components/StructuredData";
import { downloadEventIcs } from "@/lib/calendar";
import { usePublicExhibition, usePublicFloorPlans } from "@/hooks/usePublicExhibitions";
import { WhatToExpect } from "@/components/exhibition/WhatToExpect";
import { EventScheduleSection } from "@/components/exhibition/EventScheduleSection";
import { EventGallery } from "@/components/exhibition/EventGallery";
import { ExhibitorDirectory } from "@/components/exhibition/ExhibitorDirectory";
import { RefundPolicySection } from "@/components/exhibition/RefundPolicySection";
import { EventFAQ } from "@/components/exhibition/EventFAQ";
import { HallPlans } from "@/components/floorplan/HallPlans";
import PublishedFloorPlan from "@/components/PublishedFloorPlan";
import StallFloorPlan from "@/components/StallFloorPlan";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import { WhoShouldAttend } from "@/components/exhibition/WhoShouldAttend";
import { RelatedExhibitions } from "@/components/exhibition/RelatedExhibitions";
import { SimilarEvents } from "@/components/events/SimilarEvents";
import { EventSeriesDates } from "@/components/events/EventSeriesDates";
import { EventCountdown } from "@/components/events/EventCountdown";
import { EventSectionNav, type EventSection } from "@/components/events/EventSectionNav";
import { EventTicketPicker, TicketOrderSummary } from "@/components/events/EventTicketPicker";
import { basketSummary, checkoutPath, ticketPrice } from "@/lib/eventTicketBasket";
import { clampBasket, type Basket } from "@/lib/ticketOrderLines";
import { ExhibitorApplyCard } from "@/components/exhibition/ExhibitorApplyCard";
import { useExhibitorApplication } from "@/hooks/exhibitor/useExhibitorApplication";
import { trackPersonalizationInteraction } from "@/hooks/usePersonalization";
import { ApproxPrice } from "@/components/ui/approx-price";
import { formatPlace } from "@/lib/place";
import { ReportEventButton } from "@/components/events/ReportEventButton";
import { ATTENDANCE_OPTIONS, eventPlaceLabel } from "@/lib/attendanceMode";
import { eventPhase, refundUntilLabel } from "@/lib/eventCountdown";
import { eventStage, saleOpensLabel, stageChipLabel, type EventStage } from "@/lib/eventStage";
import { useMyEventTickets } from "@/hooks/useMyEventTickets";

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
// Tailwind needs whole class names: one column per fact on wide screens.
const GLANCE_LG_COLS: Record<number, string> = { 2: "lg:grid-cols-2", 3: "lg:grid-cols-3", 4: "lg:grid-cols-4", 5: "lg:grid-cols-5", 6: "lg:grid-cols-6" };

const PUBLIC_PARTICIPANT_MODULES = new Set(["PARTICIPANTS", "SPEAKERS", "SPONSORS", "VENDORS", "PARTNERS"]);
const participantLabels: Record<string, string> = { SPEAKER: "Speakers", SPONSOR: "Sponsors", VENDOR: "Vendors", PARTNER: "Partners", STAFF: "Team", CUSTOM: "Participants" };

export default function EventDetail() {
  const { id } = useParams<{ id: string }>();
  const [shareState, setShareState] = useState<"idle" | "copied" | "shared">("idle");
  const { data, isLoading, isError, refetch } = usePublicEvent(id);
  // /api/public/events/:id only returns modules that are enabled (and no `enabled` flag).
  // Each participant module (Speakers, Sponsors...) shows its people on its own, not only with the general Participants one.
  const participantsEnabled = Boolean(data?.event.moduleEnablements.some(m => PUBLIC_PARTICIPANT_MODULES.has(m.moduleType)));
  // A finished event keeps its page, but nothing on it can be bought. The server decides what "finished" means.
  const ended = data?.ended ?? false;
  const ticketingEnabled = Boolean(data?.event.moduleEnablements.some(m => m.moduleType === "TICKETING")) && !ended;
  const participantsQuery = usePublicEventParticipants(id, {}, participantsEnabled);
  const isExhibition = Boolean(data?.linkedExhibitionId);
  const ticketsQuery = usePublicEventTickets(id, ticketingEnabled);
  // A signed-in visitor's own tickets for this event: the page greets a holder differently.
  const myTickets = useMyEventTickets(id);
  // An exhibition's own content (highlights, schedule, gallery, floor plan,
  // exhibitors, FAQ) lives on the linked Exhibition. This is the page every
  // card links to, so show it here instead of hiding it behind another page.
  const linkedExhibitionId = data?.linkedExhibitionId ?? undefined;
  const exhibitionQuery = usePublicExhibition(linkedExhibitionId);
  const floorPlansQuery = usePublicFloorPlans(linkedExhibitionId);
  const exhibition = exhibitionQuery.data;
  const publishedFloorPlans = floorPlansQuery.data ?? [];

  // Applying to exhibit, the stall map's map/list switch and "find on map" from the exhibitor directory all live here,
  // so there is one event page for every kind of visitor (the old /exhibition/:id page now redirects to this one).
  const application = useExhibitorApplication(linkedExhibitionId);
  const [searchParams] = useSearchParams();
  const [floorPlanView, setFloorPlanView] = useState<"map" | "list">("map");
  const [mapFocus, setMapFocus] = useState<{ stallId: string; token: number } | null>(null);
  // Tickets picked on this page, by ticket type id; checkout receives them in its link.
  const [pickedTickets, setPickedTickets] = useState<Basket>({});
  const findStallOnMap = (stallId: string) => {
    setFloorPlanView("map");
    setMapFocus({ stallId, token: Date.now() });
    window.setTimeout(() => document.getElementById("stall-map")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };

  // Old links ended in /exhibit (or ?exhibit=1) to jump straight to the exhibitor box.
  const wantsExhibit = searchParams.has("exhibit");
  useEffect(() => {
    if (!wantsExhibit || !exhibition) return;
    const timer = window.setTimeout(() => document.getElementById("exhibitor-cta")?.scrollIntoView({ behavior: "smooth", block: "center" }), 100);
    return () => window.clearTimeout(timer);
  }, [wantsExhibit, exhibition]);

  const viewedEventId = data?.event.id;
  useEffect(() => {
    if (!viewedEventId) return;
    void trackPersonalizationInteraction({ eventId: viewedEventId, type: "VIEW", metadata: { source: "event_detail" } });
  }, [viewedEventId]);

  if (isLoading) return <div className="min-h-screen"><Header /><main className="container mx-auto px-4 min-h-[calc(100dvh-10rem)] flex flex-col justify-center space-y-5"><Skeleton className="h-8 w-2/3" /><Skeleton className="aspect-[21/9] w-full" /><Skeleton className="h-32 w-full" /></main><Footer /></div>;

  if (isError || !data) return <div className="min-h-screen"><Header /><main className="container mx-auto px-4 py-20"><ErrorState centered title="Event not found" description="This event may no longer be public." onRetry={() => refetch()} /></main><Footer /></div>;

  const { event } = data;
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
  const order = basketSummary(basket, catalog, ticketsQuery.data?.groupDiscounts);
  // With the list on the page, "Get tickets" goes to it; otherwise straight to checkout.
  const ticketsTarget = ticketsQuery.data ? "#tickets" : `/event/${event.id}/tickets`;
  const mapQuery = formatPlace(event.venue, event.city);
  const venuePin = event.physicalVenue;
  const pin = venuePin && venuePin.latitude != null && venuePin.longitude != null ? { latitude: venuePin.latitude, longitude: venuePin.longitude } : null;
  const mapUrl = event.attendanceMode === "ONLINE" ? null : pin ? directionsUrl(pin.latitude, pin.longitude) : mapQuery ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapQuery)}` : null;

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
  type HeroAction = { testId: string; kicker: string; title: string; cta?: string; to: string; icon: ReactNode; outline?: boolean; note?: string };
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
      stage === "soon" ? { testId: "event-first-screen-cta", kicker: "Tickets", title: `Sales open ${salesOpen}`, to: ticketsPath, icon: ticketIcon, note: "Come back when sales open." }
      : stage === "soldout" ? { testId: "event-first-screen-cta", kicker: "Tickets", title: "Sold out", cta: "See tickets", to: ticketsPath, icon: ticketIcon, outline: true, note: "Every ticket has been sold." }
      : minTicket !== null ? { testId: "event-first-screen-cta", kicker: "Tickets from", title: ticketPrice(minTicket, minTicketCurrency), cta: "Get tickets", to: ticketsPath, icon: ticketIcon, note: stage === "few" ? "Filling fast. Book soon." : stage === "live" ? "On today. Tickets are still on sale." : undefined }
      : { testId: "event-first-screen-cta", kicker: "Tickets", title: ticketsQuery.isLoading ? "Checking tickets…" : "Not on sale yet", cta: "See tickets", to: ticketsPath, icon: ticketIcon, outline: true }
    )
    : registrationOpen ? { testId: "event-first-screen-register", kicker: "Registration", title: "Register to attend", cta: "Register", to: `/event/${event.id}/register`, icon: <Users className="h-4 w-4" aria-hidden="true" /> }
    : null);

  // At a glance: only the facts this event has.
  const glanceIcon = "h-3.5 w-3.5";
  const refundText = exhibition?.refundPolicy ?? event.refundPolicy;
  const glance: Array<{ label: string; icon: ReactNode; value: ReactNode; extra?: ReactNode }> = [
    { label: "When", icon: <Calendar className={glanceIcon} aria-hidden="true" />, value: dateRange(event.startDate, event.endDate), extra: eventTime || undefined },
    { label: "Where", icon: event.attendanceMode === "ONLINE" ? <Monitor className={glanceIcon} aria-hidden="true" /> : <MapPin className={glanceIcon} aria-hidden="true" />, value: eventPlaceLabel(event, "Venue TBA"), extra: mapUrl ? <a href={mapUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1 text-primary underline underline-offset-4">Open map<span className="sr-only"> (opens in a new tab)</span> <ExternalLink className="h-3 w-3" aria-hidden="true" /></a> : undefined },
    ...(showEventTickets ? [{ label: "Price", icon: <Tag className={glanceIcon} aria-hidden="true" />, value: ticketsQuery.isLoading ? <Skeleton className="h-6 w-16" /> : minTicket !== null ? <>{minTicket === 0 ? (maxTicket ? `Free to ${ticketPrice(maxTicket, minTicketCurrency)}` : "Free") : `From ${ticketPrice(minTicket, minTicketCurrency)}`}{minTicketCurrency === "INR" && minTicket > 0 && <ApproxPrice inr={minTicket} />}</> : stage === "soldout" ? "Sold out" : salesOpen ? `Sales open ${salesOpen}` : "Not on sale yet" }] : []),
    ...(event.languages && event.languages.length > 0 ? [{ label: "Language", icon: <Languages className={glanceIcon} aria-hidden="true" />, value: event.languages.map((language) => language.name).join(", ") }] : []),
    ...(event.ageLimit ? [{ label: "Age", icon: <UserCheck className={glanceIcon} aria-hidden="true" />, value: `${event.ageLimit}+`, extra: `${event.ageLimit} years and over` }] : []),
    ...(event.refundCutoffHours != null ? [{ label: "Refunds", icon: <RotateCcw className={glanceIcon} aria-hidden="true" />, value: refundUntilLabel(event, event.refundCutoffHours) ?? refundCutoffLabel(event.refundCutoffHours), extra: refundText ? <a href="#refund-policy" className="inline-flex min-h-11 items-center text-primary underline underline-offset-4">Refund policy</a> : undefined }]
      : refundText ? [{ label: "Refunds", icon: <RotateCcw className={glanceIcon} aria-hidden="true" />, value: <a href="#refund-policy" className="inline-flex min-h-11 items-center text-primary underline underline-offset-4">See the policy</a> }] : []),
  ];

  // The section tabs, in page order. A section that renders nothing is left out by the nav itself.
  const hasSchedule = (exhibition?.schedules?.length ?? 0) > 0;
  const sections: EventSection[] = [
    { id: "overview", label: "About" },
    ...(showEventTickets ? [{ id: "tickets", label: "Tickets" }] : []),
    ...(hasSchedule ? [{ id: "schedule", label: "Schedule" }] : []),
    ...(exhibition ? [{ id: "gallery", label: "Photos" }] : []),
    ...(participantsEnabled ? [{ id: "participants", label: participantGroups.Speakers && Object.keys(participantGroups).length === 1 ? "Speakers" : "Participants" }] : []),
    ...(pin ? [{ id: "venue", label: "Venue" }] : []),
    ...(exhibition ? [{ id: "exhibitors", label: "Exhibitors" }] : []),
    // FAQ and the refund policy are what a visitor checks before paying; one tab for both.
    { id: (exhibition?.faqs?.length ?? 0) > 0 ? "faq" : "refund-policy", label: "Good to know" },
  ];
  const hasPhotos = (exhibition?.media?.length ?? 0) > 0;

  const shareEvent = async () => {
    const shareData = { title: event.title, text: `Check out ${event.title}`, url: window.location.href };
    try {
      if (navigator.share) {
        await navigator.share(shareData);
        setShareState("shared");
      } else {
        await navigator.clipboard.writeText(window.location.href);
        setShareState("copied");
      }
    } catch {
      setShareState("idle");
    }
  };

  const addToCalendar = () => downloadEventIcs({ id: event.id, title: event.title, venue: event.venue, city: event.city, startDate: event.startDate, endDate: event.endDate, startTime: event.startTime, endTime: event.endTime, timezone: event.timezone, url: window.location.href });

  // Wide screens: one card beside the page that books. It shows the price until tickets are picked, then the
  // order and the way to checkout. Phones get the same job from the bar at the bottom of the screen.
  const refundUntil = !ended && event.refundCutoffHours != null ? refundUntilLabel(event, event.refundCutoffHours) : null;
  const canPickHere = buyableTickets.some((ticket) => !ticket.seated);
  const fromPrice = ticketsQuery.isLoading ? <Skeleton className="h-8 w-20" />
    : minTicket !== null ? <>{ticketPrice(minTicket, minTicketCurrency)}{minTicketCurrency === "INR" && <ApproxPrice inr={minTicket} />}</>
    : stage === "soldout" ? "Sold out" : salesOpen ? `Sales open ${salesOpen}` : "Not on sale yet";
  const bookingCard = !ended && (showEventTickets || registrationOpen || myTickets.length > 0) ? (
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
              <p className="font-display text-2xl font-semibold" data-testid="event-from-price">{fromPrice}</p>
            </div>
            {canPickHere && <p className="text-sm text-muted-foreground">Pick tickets in the list. Your order shows here.</p>}
            <Button className="w-full gap-2" variant={myTickets.length > 0 ? "outline" : "default"} asChild><Link to={`/event/${event.id}/tickets`}>{ticketIcon}{buyableTickets.length === 0 && !ticketsQuery.isLoading ? "View ticket options" : "View tickets"}</Link></Button>
          </>)}
        {registrationOpen && <Button variant={ticketingEnabled ? "outline" : "default"} asChild className="w-full gap-2"><Link to={`/event/${event.id}/register`}><Users className="h-4 w-4" aria-hidden="true" />Registration</Link></Button>}
        {refundUntil && <p className="text-xs text-muted-foreground">Refunds {refundUntil.charAt(0).toLowerCase() + refundUntil.slice(1)}.</p>}
      </CardContent>
    </Card>
  ) : null;
  const showAside = Boolean(bookingCard) || (isExhibition && !ended && application.canApply);

  const seoDescription = event.seoDescription?.trim() || event.description?.trim() || `${event.title} on ExhibitTix. Discover event details, dates, venue, organizer information and ticket availability.`;
  const canonicalPath = getPublicEventPath(event.id);
  const canonicalUrl = `https://exhibittix.com${canonicalPath}`;
  // In person: the venue. Online: a virtual location (the event page). Hybrid: both.
  const structuredPlace = event.attendanceMode !== "ONLINE" && (event.venue || event.city) ? {
    "@type": "Place",
    name: event.venue || event.city || "Event venue",
    address: event.city ? { "@type": "PostalAddress", addressLocality: event.city, addressCountry: "IN" } : undefined,
  } : undefined;
  const structuredVirtual = event.attendanceMode && event.attendanceMode !== "IN_PERSON" ? { "@type": "VirtualLocation", url: canonicalUrl } : undefined;
  const structuredLocation = structuredPlace && structuredVirtual ? [structuredPlace, structuredVirtual] : structuredPlace ?? structuredVirtual;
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
                actions={<>
                  <Button type="button" variant="outline" className="gap-2" onClick={shareEvent}><Share2 className="h-4 w-4" aria-hidden="true" />{shareState === "copied" ? "Link copied" : shareState === "shared" ? "Shared" : "Share"}</Button>
                  {!ended && event.startDate && <Button type="button" variant="outline" className="gap-2" onClick={addToCalendar}><CalendarPlus className="h-4 w-4" aria-hidden="true" />Add to calendar</Button>}
                </>}
                lead={!ended ? <EventCountdown startDate={event.startDate} endDate={event.endDate} startTime={event.startTime} endTime={event.endTime} timezone={event.timezone} /> : undefined}
              />
            </div>
          </div>
          {heroAction && <div className="hidden w-full max-w-sm shrink-0 rounded-2xl bg-card p-5 text-card-foreground shadow-xl lg:block" data-testid={heroAction.testId}>
            <p className="text-xs font-medium text-muted-foreground">{heroAction.kicker}</p>
            <p className="mt-1 font-display text-2xl font-semibold">{heroAction.title}</p>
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

      <section className={`container mx-auto px-4 pb-8 pt-6 ${ticketingEnabled || myTickets.length > 0 ? "pb-28 lg:pb-8" : ""}`}>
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
            <Card id="overview" className="scroll-mt-44"><CardHeader><CardTitle as="h2">About this event</CardTitle></CardHeader><CardContent><p className="whitespace-pre-wrap text-muted-foreground leading-7">{event.description || "More event information will be available soon."}</p></CardContent></Card>

            <div id="tickets" className="scroll-mt-44 empty:hidden">
            {showEventTickets && ticketsQuery.isLoading && <Card><CardHeader><CardTitle as="h2">Tickets</CardTitle></CardHeader><CardContent><div className="space-y-3"><Skeleton className="h-16" /><Skeleton className="h-16" /></div></CardContent></Card>}
            {showEventTickets && ticketsQuery.isError && <Card><CardHeader><CardTitle as="h2">Tickets</CardTitle></CardHeader><CardContent><ErrorState title="Tickets temporarily unavailable" description="We couldn’t load ticket availability. Please try again." onRetry={() => ticketsQuery.refetch()} /></CardContent></Card>}
            {showEventTickets && !ticketsQuery.isLoading && !ticketsQuery.isError && ticketsQuery.data && <Card>
              <CardHeader><CardTitle as="h2">Tickets</CardTitle></CardHeader>
              <CardContent className="space-y-4">
                {ticketsQuery.data.ticketTypes.length === 0
                  ? <p className="text-sm text-muted-foreground">{ticketsQuery.data.nextSaleStartsAt ? `Sales open ${saleOpensLabel(ticketsQuery.data.nextSaleStartsAt, event.timezone)}.` : "Ticket sales are not available yet."}</p>
                  : <EventTicketPicker eventId={event.id} tickets={ticketsQuery.data.ticketTypes} groupDiscounts={ticketsQuery.data.groupDiscounts} paidNotOnSale={paidNotOnSale} basket={basket} onChange={setPickedTickets} summaryClassName="lg:hidden" />}
              </CardContent>
            </Card>}
            </div>

            {exhibition && <>
              <div className="rounded-xl border bg-card p-6 empty:hidden"><WhatToExpect highlights={exhibition.highlights} /></div>
              <div className="rounded-xl border bg-card p-6 empty:hidden"><WhoShouldAttend audiences={exhibition.audiences} /></div>
              <div id="schedule" className="scroll-mt-44 rounded-xl border bg-card p-6 empty:hidden"><EventScheduleSection schedule={exhibition.schedules} timezone={event.timezone} /></div>
              <div id="gallery" className="scroll-mt-44 rounded-xl border bg-card p-6 empty:hidden"><EventGallery media={exhibition.media} exhibitionName={exhibition.name} /></div>
            </>}

            <div id="participants" className="scroll-mt-44 empty:hidden">
            {participantsEnabled && participantsQuery.isLoading && <Card><CardHeader><CardTitle as="h2">Event participants</CardTitle></CardHeader><CardContent><div className="grid sm:grid-cols-2 gap-3"><Skeleton className="h-20" /><Skeleton className="h-20" /></div></CardContent></Card>}
            {participantsEnabled && participantsQuery.isError && <Card><CardHeader><CardTitle as="h2">Event participants</CardTitle></CardHeader><CardContent><ErrorState title="Participants temporarily unavailable" description="We couldn’t load event participants. Please try again." onRetry={() => participantsQuery.refetch()} /></CardContent></Card>}
            {participantsEnabled && !participantsQuery.isLoading && !participantsQuery.isError && participantsQuery.data && participants.length === 0 && <Card><CardHeader><CardTitle as="h2">Event participants</CardTitle></CardHeader><CardContent><p className="text-sm text-muted-foreground">No participants have been announced yet.</p></CardContent></Card>}
            {participantsEnabled && !participantsQuery.isLoading && !participantsQuery.isError && participants.length > 0 && <Card><CardHeader><CardTitle as="h2">Event participants</CardTitle></CardHeader><CardContent className="space-y-7">{Object.entries(participantGroups).map(([group, items]) => <section key={group}><h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">{group}</h3><div className="grid sm:grid-cols-2 gap-4">{items.map(participant => <Link key={participant.id} to={`${getPublicEventPath(event.id)}/participants/${participant.id}`} className="flex gap-3 rounded-xl border p-4 transition-colors hover:bg-muted/50">{participant.photoUrl ? <img src={participant.photoUrl} alt="" className="h-14 w-14 rounded-lg object-cover shrink-0" /> : <div className="h-14 w-14 rounded-lg bg-muted flex items-center justify-center shrink-0"><Users className="w-5 h-5 text-muted-foreground" /></div>}<div className="min-w-0"><p className="font-semibold truncate">{participant.name}</p>{(participant.title || participant.organization) && <p className="text-sm text-muted-foreground">{[participant.title, participant.organization].filter(Boolean).join(" · ")}</p>}{participant.bio && <p className="mt-1 text-sm text-muted-foreground line-clamp-3">{participant.bio}</p>}</div></Link>)}</div></section>)}</CardContent></Card>}
            </div>

            {pin && (
              <Card id="venue" className="scroll-mt-44">
                <CardHeader><CardTitle as="h2">Getting there</CardTitle></CardHeader>
                <CardContent className="space-y-3">
                  <Suspense fallback={<Skeleton className="h-64 w-full rounded-xl" />}>
                    <VenueLocationMap latitude={pin.latitude} longitude={pin.longitude} label={event.physicalVenue?.name ?? event.venue ?? "the venue"} />
                  </Suspense>
                  <p className="text-sm text-muted-foreground">{[event.physicalVenue?.name ?? event.venue, event.physicalVenue?.address, event.physicalVenue?.city ?? event.city].filter(Boolean).join(", ")}</p>
                  <Button variant="outline" asChild className="gap-2"><a href={directionsUrl(pin.latitude, pin.longitude)} target="_blank" rel="noreferrer"><MapPin className="h-4 w-4" aria-hidden="true" />Get directions<span className="sr-only"> (opens in a new tab)</span></a></Button>
                </CardContent>
              </Card>
            )}




            {exhibition && (publishedFloorPlans.length > 0 || (exhibition.stalls ?? []).length > 0) && (
              <div id="stall-map" className="min-w-0 scroll-mt-44">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <h2 className="font-display text-xl font-semibold">Exhibitor stall layout</h2>
                  {publishedFloorPlans.length > 0 && (
                    <Tabs value={floorPlanView} onValueChange={(v) => setFloorPlanView(v as "map" | "list")}>
                      <TabsList>
                        <TabsTrigger value="map">Map view</TabsTrigger>
                        <TabsTrigger value="list">List view</TabsTrigger>
                      </TabsList>
                    </Tabs>
                  )}
                </div>
                {publishedFloorPlans.length > 0 && floorPlanView === "map" ? (
                  <HallPlans floorPlans={publishedFloorPlans} focusStallId={mapFocus?.stallId}>
                    {(plan) => (
                      <PublishedFloorPlan
                        floorPlan={plan}
                        exhibitionTitle={exhibition.name}
                        focusStall={mapFocus}
                        canApply={!ended && application.canApply}
                        onApply={!ended && application.canApply ? application.apply : undefined}
                        applyPending={application.applying}
                      />
                    )}
                  </HallPlans>
                ) : (
                  <StallFloorPlan
                    exhibitionId={exhibition.id}
                    exhibitionTitle={exhibition.name}
                    stalls={exhibition.stalls ?? []}
                    canApply={!ended && application.canApply}
                    onApply={!ended && application.canApply ? application.apply : undefined}
                    applyPending={application.applying}
                  />
                )}
              </div>
            )}
            {linkedExhibitionId && <div id="exhibitors" className="scroll-mt-44 empty:hidden"><ExhibitorDirectory exhibitionId={linkedExhibitionId} onFindStall={publishedFloorPlans.length > 0 ? findStallOnMap : undefined} /></div>}

            {exhibition && <div id="faq" className="scroll-mt-44 rounded-xl border bg-card p-6 empty:hidden"><EventFAQ faqs={exhibition.faqs} /></div>}
            <div id="refund-policy" className="scroll-mt-44 rounded-xl border bg-card p-6 empty:hidden"><RefundPolicySection refundPolicy={exhibition?.refundPolicy ?? event.refundPolicy} terms={exhibition?.terms ?? event.terms} /></div>

            <Card id="organizer" className="scroll-mt-44"><CardHeader><CardTitle as="h2">Organizer</CardTitle></CardHeader><CardContent><div className="flex items-start gap-4">{event.organizer.logoUrl ? <img src={event.organizer.logoUrl} alt="" className="w-14 h-14 rounded-xl object-cover" /> : <div className="w-14 h-14 rounded-xl bg-muted flex items-center justify-center"><Building2 className="w-6 h-6" /></div>}<div><p className="font-semibold">{event.organizer.name}</p><p className="text-sm text-muted-foreground">{[event.organizer.city, event.organizer.state].filter(Boolean).join(", ")}</p>{event.organizer.followerCount ? <p className="text-sm text-muted-foreground" data-testid="organizer-follower-count">{followerCountLabel(event.organizer.followerCount)}</p> : null}{event.organizer.slug && <Link className="text-sm text-primary hover:underline" to={`/organizers/${event.organizer.slug}`}>View organizer</Link>}</div></div>{event.organizer.slug && <div className="mt-4"><FollowButton organizerId={event.organizer.id} slug={event.organizer.slug} returnTo={canonicalPath} /></div>}</CardContent></Card>
            <Card><CardHeader><CardTitle as="h2">Explore more events</CardTitle></CardHeader><CardContent><div className="flex flex-wrap gap-2">
              {event.city && <Link className="rounded-full border px-3 py-2.5 text-sm hover:bg-muted md:py-1.5" to={`/events?city=${encodeURIComponent(event.city)}`}>Events in {event.city}</Link>}
              {event.eventType && <Link className="rounded-full border px-3 py-2.5 text-sm hover:bg-muted md:py-1.5" to={`/events?eventType=${encodeURIComponent(event.eventType)}`}>{event.eventType.charAt(0) + event.eventType.slice(1).toLowerCase()} events</Link>}
              {event.category?.id && <Link className="rounded-full border px-3 py-2.5 text-sm hover:bg-muted md:py-1.5" to={`/events?categoryId=${encodeURIComponent(event.category.id)}`}>{event.category.name} events</Link>}
              {event.category?.id && event.genre && <Link className="rounded-full border px-3 py-2.5 text-sm hover:bg-muted md:py-1.5" to={`/events?categoryId=${encodeURIComponent(event.category.id)}&genreId=${encodeURIComponent(event.genre.id)}`}>{event.genre.name} events</Link>}
              <Link className="rounded-full border px-3 py-2.5 text-sm hover:bg-muted md:py-1.5" to="/events">Browse all events</Link>
            </div></CardContent></Card>
            <div className="flex justify-center lg:justify-start"><ReportEventButton eventId={event.id} returnTo={canonicalPath} /></div>
          </div>

          {showAside && <aside className="space-y-4 lg:sticky lg:top-48 lg:self-start">
            {bookingCard && <div className="hidden lg:block">{bookingCard}</div>}
            {isExhibition && !ended && application.canApply && <ExhibitorApplyCard application={application} />}
          </aside>}
        </div>
        {!ended && <div className="mt-14 border-t border-border/60 pt-10 empty:hidden"><EventSeriesDates eventId={event.id} /></div>}
        {exhibition && (
          <div className="mt-14 border-t border-border/60 pt-10">
            <RelatedExhibitions currentExhibitionId={exhibition.id} category={exhibition.category} city={exhibition.city} />
          </div>
        )}
        {!exhibition && !ended && (
          <div className="mt-14 border-t border-border/60 pt-10 empty:hidden">
            <SimilarEvents currentEventId={event.id} categoryId={event.category?.id ?? null} eventType={event.eventType ?? null} />
          </div>
        )}
        {event.madeWithBadge && (
          <p className="mt-10 text-center text-xs text-muted-foreground" data-testid="made-with-badge">
            <Link to="/pricing?utm_source=made_with_badge" className="underline-offset-4 hover:text-foreground hover:underline">
              Made with ExhibitTix · Run your own event free
            </Link>
          </p>
        )}
      </section>
      {/* Phones: the booking card's job, kept reachable at the bottom of the screen. */}
      {((ticketingEnabled && !ticketsQuery.isError) || myTickets.length > 0) && (
        <div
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
