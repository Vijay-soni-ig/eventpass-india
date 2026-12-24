import { Fragment, lazy, Suspense, useEffect } from "react";
import { EventCoverFallback } from "@/components/ui/event-cover-fallback";
import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { BadgeCheck, Building2, Calendar, CalendarPlus, ExternalLink, Link2, Mail, MapPin, Monitor, Phone, Share2, Ticket, Users } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { ExhibitorApplyCard } from "@/components/exhibition/ExhibitorApplyCard";
import { useExhibitorApplication } from "@/hooks/exhibitor/useExhibitorApplication";
import { telHref, useSiteContact } from "@/hooks/useSiteContact";
import { trackPersonalizationInteraction } from "@/hooks/usePersonalization";
import { ApproxPrice } from "@/components/ui/approx-price";
import { formatPlace } from "@/lib/place";
import { ReportEventButton } from "@/components/events/ReportEventButton";
import { ATTENDANCE_OPTIONS, eventPlaceLabel } from "@/lib/attendanceMode";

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
/** "Free" or "₹1,500"; other currencies keep their code. */
const ticketPrice = (amount: number, currency: string) => amount === 0 ? "Free" : `${currency === "INR" ? "₹" : `${currency} `}${amount.toLocaleString("en-IN")}`;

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
  const contact = useSiteContact();
  const [searchParams] = useSearchParams();
  const [floorPlanView, setFloorPlanView] = useState<"map" | "list">("map");
  const [mapFocus, setMapFocus] = useState<{ stallId: string; token: number } | null>(null);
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
  const ticketPreview = availableTickets.slice(0, 3);
  // Until the organizer can be paid, paid tickets are listed but not on sale; free ones still are.
  const paidNotOnSale = ticketsQuery.data?.paidTicketsOnSale === false;
  const notOnSale = (ticket: { price: number | string }) => paidNotOnSale && Number(ticket.price) > 0;
  const buyableTickets = availableTickets.filter(ticket => !notOnSale(ticket));
  const minTicket = buyableTickets.length ? Math.min(...buyableTickets.map(ticket => Number(ticket.price))) : null;
  const minTicketCurrency = buyableTickets[0]?.currency ?? "INR";
  const mapQuery = formatPlace(event.venue, event.city);
  const venuePin = event.physicalVenue;
  const pin = venuePin && venuePin.latitude != null && venuePin.longitude != null ? { latitude: venuePin.latitude, longitude: venuePin.longitude } : null;
  const mapUrl = event.attendanceMode === "ONLINE" ? null : pin ? directionsUrl(pin.latitude, pin.longitude) : mapQuery ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapQuery)}` : null;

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
      <section className="bg-secondary/30 py-3"><div className="container mx-auto px-4 flex items-center justify-between gap-3">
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
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={shareEvent} className="gap-2" aria-label="Share event"><Share2 className="w-4 h-4" />{shareState === "copied" ? "Link copied" : shareState === "shared" ? "Shared" : "Share"}</Button>
        </div>
      </div></section>

      <section className={`container mx-auto px-4 py-8 ${ticketingEnabled ? "pb-28 lg:pb-8" : ""}`}>
        {ended && (
          <Alert variant="info" className="mb-6" data-testid="event-ended-notice">
            <AlertTitle>This event has ended</AlertTitle>
            <AlertDescription>
              Tickets and registration are closed. You can still read the details below.{" "}
              <Link to="/events" className="font-medium text-primary underline underline-offset-4">Browse upcoming events</Link>
            </AlertDescription>
          </Alert>
        )}
        <div className="overflow-hidden rounded-2xl border bg-card">
          <div className="h-56 w-full bg-muted sm:h-72 lg:h-80">{event.coverImageUrl ? <img src={event.coverImageUrl} alt={`${event.title} cover image`} className="w-full h-full object-cover" decoding="async" /> : <EventCoverFallback type={event.eventType} category={event.category?.name} iconClassName="h-14 w-14" />}</div>
          <div className="p-6 md:p-8">
            <div className="flex flex-wrap gap-2 mb-3"><span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">{event.category?.name ?? event.eventType}</span>{event.genre && <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">{event.genre.name}</span>}{event.format && <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">{event.format.name}</span>}{event.attendanceMode && event.attendanceMode !== "IN_PERSON" && <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">{ATTENDANCE_OPTIONS.find((option) => option.value === event.attendanceMode)?.label}</span>}{event.languages && event.languages.length > 0 && <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">{event.languages.map((language) => language.name).join(", ")}</span>}</div>
            <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <h1 className="font-display text-3xl md:text-4xl font-semibold">{event.title}</h1>
              {showEventTickets && !ended && (
                <div className="hidden shrink-0 items-center gap-4 rounded-xl border bg-muted/40 px-4 py-3 lg:flex" data-testid="event-first-screen-cta">
                  {minTicket !== null && <div><p className="text-xs text-muted-foreground">Tickets from</p><p className="font-display text-xl font-semibold">{ticketPrice(minTicket, minTicketCurrency)}</p></div>}
                  <Button asChild className="gap-2"><Link to={`/event/${event.id}/tickets`}><Ticket className="w-4 h-4" />Get tickets</Link></Button>
                </div>
              )}
            </div>
            <EventSocialProof eventId={event.id} interestedCount={event.interestedCount ?? 0} followerCount={event.organizer.followerCount} linkedExhibitionId={data.linkedExhibitionId} returnTo={canonicalPath} />
            {!ended && <EventCountdown className="mt-5" startDate={event.startDate} endDate={event.endDate} startTime={event.startTime} endTime={event.endTime} timezone={event.timezone} />}
            <div className="mt-5 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
              <div className="flex gap-3 rounded-xl bg-muted/50 p-4"><Calendar className="w-5 h-5 text-primary shrink-0" /><div><p className="font-medium">When</p><p className="text-muted-foreground">{dateRange(event.startDate, event.endDate)}</p>{timeRange(event.startTime, event.endTime) && <p className="text-muted-foreground">{timeRange(event.startTime, event.endTime)} {event.timezone === "Asia/Kolkata" ? "IST" : event.timezone}</p>}</div></div>
              <div className="flex gap-3 rounded-xl bg-muted/50 p-4">{event.attendanceMode === "ONLINE" ? <Monitor className="w-5 h-5 text-primary shrink-0" /> : <MapPin className="w-5 h-5 text-primary shrink-0" />}<div><p className="font-medium">Where</p><p className="text-muted-foreground">{eventPlaceLabel(event, "Venue TBA")}</p>{mapUrl && <a href={mapUrl} target="_blank" rel="noreferrer" className="mt-1 inline-flex min-h-11 items-center gap-1 text-primary underline underline-offset-4">Open map<span className="sr-only"> (opens in a new tab)</span> <ExternalLink className="w-3 h-3" /></a>}</div></div>
              <div className="flex gap-3 rounded-xl bg-muted/50 p-4"><Building2 className="w-5 h-5 text-primary shrink-0" /><div><p className="font-medium">Organized by</p><p className="text-muted-foreground">{event.organizer.name}</p>{event.organizer.verified && <p className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-success-ink" data-testid="organizer-verified"><BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" />Verified organizer</p>}</div></div>
            </div>
          </div>
        </div>

        <div className="grid lg:grid-cols-3 gap-8 mt-8">
          <div className="lg:col-span-2 space-y-8">
            <Card><CardHeader><CardTitle as="h2">About this event</CardTitle></CardHeader><CardContent><p className="whitespace-pre-wrap text-muted-foreground leading-7">{event.description || "More event information will be available soon."}</p></CardContent></Card>

            {exhibition && <>
              <div className="rounded-xl border bg-card p-6 empty:hidden"><WhatToExpect highlights={exhibition.highlights} /></div>
              <div className="rounded-xl border bg-card p-6 empty:hidden"><WhoShouldAttend audiences={exhibition.audiences} /></div>
              <div className="rounded-xl border bg-card p-6 empty:hidden"><EventScheduleSection schedule={exhibition.schedules} /></div>
              <div className="rounded-xl border bg-card p-6 empty:hidden"><EventGallery media={exhibition.media} exhibitionName={exhibition.name} /></div>
            </>}

            {pin && (
              <Card>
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

            {showEventTickets && ticketsQuery.isLoading && <Card><CardHeader><CardTitle as="h2">Tickets</CardTitle></CardHeader><CardContent><div className="space-y-3"><Skeleton className="h-16" /><Skeleton className="h-16" /></div></CardContent></Card>}
            {showEventTickets && ticketsQuery.isError && <Card><CardHeader><CardTitle as="h2">Tickets</CardTitle></CardHeader><CardContent><ErrorState title="Tickets temporarily unavailable" description="We couldn’t load ticket availability. Please try again." onRetry={() => ticketsQuery.refetch()} /></CardContent></Card>}
            {showEventTickets && !ticketsQuery.isLoading && !ticketsQuery.isError && ticketsQuery.data && <Card>
              <CardHeader><CardTitle as="h2">Tickets</CardTitle></CardHeader>
              <CardContent className="space-y-4">
                {ticketsQuery.data.ticketTypes.length === 0 ? <p className="text-sm text-muted-foreground">Ticket sales are not available yet.</p> : ticketPreview.length === 0 ? <p className="text-sm text-muted-foreground">All currently listed tickets are sold out.</p> : <>
                  <div className="grid sm:grid-cols-2 gap-3">{ticketPreview.map(ticket => <div key={ticket.id} className="rounded-xl border p-4 transition-shadow duration-base ease-standard hover:shadow-md"><div className="flex items-start justify-between gap-3"><div><p className="font-semibold">{ticket.name}</p>{ticket.description && <p className="mt-1 text-sm text-muted-foreground line-clamp-2">{ticket.description}</p>}</div><span className="font-semibold whitespace-nowrap">{ticketPrice(Number(ticket.price), ticket.currency)}{ticket.currency === "INR" && <ApproxPrice inr={Number(ticket.price)} />}</span></div>{notOnSale(ticket) ? <p className="mt-3 text-xs text-muted-foreground">Paid tickets aren't on sale yet</p> : <p className={`mt-3 text-xs ${Number(ticket.remaining) <= 10 ? "font-medium text-warning-ink" : "text-muted-foreground"}`}>{Number(ticket.remaining) <= 10 ? `Only ${ticket.remaining} left` : `${ticket.remaining} remaining`}</p>}</div>)}</div>
                  {minTicket !== null && <p className="text-sm text-muted-foreground">Tickets from <span className="font-medium text-foreground">{ticketPrice(minTicket, minTicketCurrency)}</span>{minTicketCurrency === "INR" && <ApproxPrice inr={minTicket} />}.</p>}
                </>}
              </CardContent>
            </Card>}

            {participantsEnabled && participantsQuery.isLoading && <Card><CardHeader><CardTitle as="h2">Event participants</CardTitle></CardHeader><CardContent><div className="grid sm:grid-cols-2 gap-3"><Skeleton className="h-20" /><Skeleton className="h-20" /></div></CardContent></Card>}
            {participantsEnabled && participantsQuery.isError && <Card><CardHeader><CardTitle as="h2">Event participants</CardTitle></CardHeader><CardContent><ErrorState title="Participants temporarily unavailable" description="We couldn’t load event participants. Please try again." onRetry={() => participantsQuery.refetch()} /></CardContent></Card>}
            {participantsEnabled && !participantsQuery.isLoading && !participantsQuery.isError && participantsQuery.data && participants.length === 0 && <Card><CardHeader><CardTitle as="h2">Event participants</CardTitle></CardHeader><CardContent><p className="text-sm text-muted-foreground">No participants have been announced yet.</p></CardContent></Card>}
            {participantsEnabled && !participantsQuery.isLoading && !participantsQuery.isError && participants.length > 0 && <Card><CardHeader><CardTitle as="h2">Event participants</CardTitle></CardHeader><CardContent className="space-y-7">{Object.entries(participantGroups).map(([group, items]) => <section key={group}><h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">{group}</h3><div className="grid sm:grid-cols-2 gap-4">{items.map(participant => <Link key={participant.id} to={`${getPublicEventPath(event.id)}/participants/${participant.id}`} className="flex gap-3 rounded-xl border p-4 transition-colors hover:bg-muted/50">{participant.photoUrl ? <img src={participant.photoUrl} alt="" className="h-14 w-14 rounded-lg object-cover shrink-0" /> : <div className="h-14 w-14 rounded-lg bg-muted flex items-center justify-center shrink-0"><Users className="w-5 h-5 text-muted-foreground" /></div>}<div className="min-w-0"><p className="font-semibold truncate">{participant.name}</p>{(participant.title || participant.organization) && <p className="text-sm text-muted-foreground">{[participant.title, participant.organization].filter(Boolean).join(" · ")}</p>}{participant.bio && <p className="mt-1 text-sm text-muted-foreground line-clamp-3">{participant.bio}</p>}</div></Link>)}</div></section>)}</CardContent></Card>}

            {exhibition && (publishedFloorPlans.length > 0 || (exhibition.stalls ?? []).length > 0) && (
              <div id="stall-map" className="min-w-0 scroll-mt-24">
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
            {linkedExhibitionId && <ExhibitorDirectory exhibitionId={linkedExhibitionId} onFindStall={publishedFloorPlans.length > 0 ? findStallOnMap : undefined} />}

            <div className="rounded-xl border bg-card p-6 empty:hidden"><RefundPolicySection refundPolicy={exhibition?.refundPolicy ?? event.refundPolicy} terms={exhibition?.terms ?? event.terms} /></div>
            {exhibition && <div className="rounded-xl border bg-card p-6 empty:hidden"><EventFAQ faqs={exhibition.faqs} /></div>}

            <Card><CardHeader><CardTitle as="h2">Organizer</CardTitle></CardHeader><CardContent><div className="flex items-start gap-4">{event.organizer.logoUrl ? <img src={event.organizer.logoUrl} alt="" className="w-14 h-14 rounded-xl object-cover" /> : <div className="w-14 h-14 rounded-xl bg-muted flex items-center justify-center"><Building2 className="w-6 h-6" /></div>}<div><p className="font-semibold">{event.organizer.name}</p><p className="text-sm text-muted-foreground">{[event.organizer.city, event.organizer.state].filter(Boolean).join(", ")}</p>{event.organizer.followerCount ? <p className="text-sm text-muted-foreground" data-testid="organizer-follower-count">{followerCountLabel(event.organizer.followerCount)}</p> : null}{event.organizer.slug && <Link className="text-sm text-primary hover:underline" to={`/organizers/${event.organizer.slug}`}>View organizer</Link>}</div></div>{event.organizer.slug && <div className="mt-4"><FollowButton organizerId={event.organizer.id} slug={event.organizer.slug} returnTo={canonicalPath} /></div>}</CardContent></Card>
            <Card><CardHeader><CardTitle as="h2">Explore more events</CardTitle></CardHeader><CardContent><div className="flex flex-wrap gap-2">
              {event.city && <Link className="rounded-full border px-3 py-2.5 text-sm hover:bg-muted md:py-1.5" to={`/events?city=${encodeURIComponent(event.city)}`}>Events in {event.city}</Link>}
              {event.eventType && <Link className="rounded-full border px-3 py-2.5 text-sm hover:bg-muted md:py-1.5" to={`/events?eventType=${encodeURIComponent(event.eventType)}`}>{event.eventType.charAt(0) + event.eventType.slice(1).toLowerCase()} events</Link>}
              {event.category?.id && <Link className="rounded-full border px-3 py-2.5 text-sm hover:bg-muted md:py-1.5" to={`/events?categoryId=${encodeURIComponent(event.category.id)}`}>{event.category.name} events</Link>}
              {event.category?.id && event.genre && <Link className="rounded-full border px-3 py-2.5 text-sm hover:bg-muted md:py-1.5" to={`/events?categoryId=${encodeURIComponent(event.category.id)}&genreId=${encodeURIComponent(event.genre.id)}`}>{event.genre.name} events</Link>}
              <Link className="rounded-full border px-3 py-2.5 text-sm hover:bg-muted md:py-1.5" to="/events">Browse all events</Link>
            </div></CardContent></Card>
          </div>

          <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
            <Card><CardHeader><CardTitle as="h2">{ended ? "Event details" : "Plan your visit"}</CardTitle></CardHeader><CardContent className="space-y-3">
            {showEventTickets && minTicket !== null && (
              <div className="rounded-xl bg-muted/50 p-4">
                <p className="text-xs text-muted-foreground">Tickets from</p>
                <p className="font-display text-2xl font-semibold" data-testid="event-from-price">{ticketPrice(minTicket, minTicketCurrency)}{minTicketCurrency === "INR" && <ApproxPrice inr={minTicket} />}</p>
              </div>
            )}
            <ul className="space-y-1.5 text-sm text-muted-foreground">
              <li className="flex gap-2"><Calendar className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />{dateRange(event.startDate, event.endDate)}</li>
              <li className="flex gap-2">{event.attendanceMode === "ONLINE" ? <Monitor className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" /> : <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />}{eventPlaceLabel(event, "Venue TBA")}</li>
            </ul>
            {showEventTickets && <Button className="w-full gap-2" asChild><Link to={`/event/${event.id}/tickets`}><Ticket className="w-4 h-4" />{buyableTickets.length === 0 && !ticketsQuery.isLoading ? "View ticket options" : "View tickets"}</Link></Button>}
            {!ended && event.moduleEnablements.some(m => m.moduleType === "REGISTRATION") && <Button variant={ticketingEnabled ? "ghost" : "default"} asChild className="w-full gap-2"><Link to={`/event/${event.id}/register`}><Users className="w-4 h-4" />Registration</Link></Button>}
            {!ended && event.startDate && <Button variant="ghost" className="w-full gap-2" onClick={() => downloadEventIcs({ id: event.id, title: event.title, venue: event.venue, city: event.city, startDate: event.startDate, endDate: event.endDate, startTime: event.startTime, endTime: event.endTime, timezone: event.timezone, url: window.location.href })}><CalendarPlus className="w-4 h-4" />Add to calendar</Button>}
            <Button variant="ghost" className="w-full gap-2" onClick={shareEvent}><Link2 className="w-4 h-4" />{shareState === "copied" ? "Link copied" : "Share event"}</Button>
            {!ended && <p className="text-xs text-muted-foreground text-center">Availability is checked from the published event catalog.</p>}
            <div className="flex justify-center"><ReportEventButton eventId={event.id} returnTo={canonicalPath} /></div>
          </CardContent></Card>
            {isExhibition && !ended && application.canApply && <ExhibitorApplyCard application={application} />}
            <Card className="p-4">
              <h4 className="mb-3 font-semibold">Need help?</h4>
              <div className="space-y-2">
                {contact.supportPhone && <a href={telHref(contact.supportPhone)} className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><Phone className="h-4 w-4" aria-hidden="true" />{contact.supportPhone}</a>}
                <a href={`mailto:${contact.supportEmail}`} className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><Mail className="h-4 w-4" aria-hidden="true" />{contact.supportEmail}</a>
              </div>
            </Card>
          </aside>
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
      {/* Phones: keep the primary action reachable without scrolling to "Plan your visit". */}
      {ticketingEnabled && !ticketsQuery.isError && (
        <div
          className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/95 px-4 pt-3 shadow-lg backdrop-blur-md lg:hidden"
          style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
        >
          <div className="flex items-center gap-3">
            {minTicket !== null && (
              <div className="shrink-0 leading-tight">
                <p className="text-xs text-muted-foreground">From</p>
                <p className="font-display text-lg font-semibold">{ticketPrice(minTicket, minTicketCurrency)}</p>
              </div>
            )}
            <Button className="flex-1 gap-2" size="lg" asChild>
              <Link to={`/event/${event.id}/tickets`}>
                <Ticket className="w-4 h-4" />
                {buyableTickets.length === 0 && !ticketsQuery.isLoading ? "View ticket options" : "Get tickets"}
              </Link>
            </Button>
          </div>
        </div>
      )}
    </main>
    <Footer />
  </div>;
}
