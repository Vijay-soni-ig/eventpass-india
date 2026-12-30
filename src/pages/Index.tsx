import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Calendar, Search, Ticket, QrCode, CalendarClock, Flame, Gift } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Reveal } from "@/components/ui/reveal";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import SeoHead from "@/components/SeoHead";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { Rail } from "@/components/home/Rail";
import { EventsQueryRail } from "@/components/home/EventsQueryRail";
import { HomeSearch } from "@/components/home/HomeSearch";
import { eventCoverPhotoSources, pickEventCoverPhoto } from "@/lib/eventCoverPhoto";
import { EventPosterCard } from "@/components/home/EventPosterCard";
import { usePublicExhibitions } from "@/hooks/usePublicExhibitions";
import { CityCard } from "@/components/CityCard";
import { usePublicCities } from "@/hooks/usePublicCities";
import { mergeCityTiles } from "@/lib/cityMatch";
import { NearbyEventsSection } from "@/components/home/NearbyEventsSection";
import { RecommendedEventsSection } from "@/components/home/RecommendedEventsSection";
import { HeroBannerSlider, type HeroSlide } from "@/components/home/HeroBannerSlider";
import { PopularOrganizersSection } from "@/components/home/PopularOrganizersSection";
import { PerformersSection } from "@/components/home/PerformersSection";
import { useHomeBanners } from "@/hooks/useHomepage";
import { trackPersonalizationInteraction } from "@/hooks/usePersonalization";
import { useCity } from "@/hooks/useCityContext";
import { deriveExhibitionCities, deriveExhibitionCategories } from "@/lib/discovery";
import { localDateString, presetRange } from "@/lib/eventDateFilters";

type UpcomingFilter = "all" | "weekend" | "week" | "month";

const UPCOMING_FILTERS: { key: UpcomingFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "weekend", label: "This weekend" },
  { key: "week", label: "This week" },
  { key: "month", label: "This month" },
];

// One short "how it works" for visitors. Everything it says maps to something that ships: search and filters
// (Discover), online payment, QR tickets and scanner check-in. No counts or satisfaction claims.
const HOW_IT_WORKS = [
  { icon: Search, title: "Find an event", description: "Search by city, category or date and open the event page for the schedule, venue and ticket prices." },
  { icon: Ticket, title: "Book your ticket", description: "Pay online and get an instant, verified confirmation. Your ticket is saved in your account." },
  { icon: QrCode, title: "Scan and walk in", description: "Show the QR code on your phone at the gate. Nothing to print." },
];

const CARD_SKELETON_COUNT = 4;

function ExhibitionCardSkeleton() {
  return (
    <div className="rounded-xl border border-border/50 overflow-hidden">
      <Skeleton className="aspect-video w-full rounded-none" />
      <div className="p-4 space-y-3">
        <Skeleton className="h-5 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-9 w-full" />
      </div>
    </div>
  );
}

const Index = () => {
  const [upcomingFilter, setUpcomingFilter] = useState<UpcomingFilter>("all");
  const { data: exhibitions = [], isLoading, isError, refetch } = usePublicExhibitions();
  const { city: visitorCity } = useCity();
  const { data: banners = [] } = useHomeBanners(visitorCity);

  // Real per-city and per-category counts derived from the live/public exhibitions this page already fetched,
  // shared with the header and listing pages via lib/discovery.ts.
  const cities = useMemo(() => deriveExhibitionCities(exhibitions), [exhibitions]);
  const categories = useMemo(() => deriveExhibitionCategories(exhibitions), [exhibitions]);

  // Landmark photos come from the admin-managed city catalogue, never from event covers.
  const { data: catalog = [] } = usePublicCities();
  const cityTiles = useMemo(() => mergeCityTiles(cities, catalog), [cities, catalog]);

  // The slider shows approved banners. Until an organizer has one live, it falls back to the covers of the first
  // featured events, and only if there are none to the plain brand picture, so the top of the page is never empty.
  const slides = useMemo<HeroSlide[]>(() => {
    if (banners.length > 0) return banners.map((b) => ({ id: b.id, imageUrl: b.imageUrl, alt: b.alt, eventId: b.eventId, sponsored: b.sponsored, bannerId: b.id }));
    const fromEvents = exhibitions
      .filter((ex) => !!ex.coverImageUrl)
      .slice(0, 3)
      .map((ex): HeroSlide => ({ id: ex.id, imageUrl: ex.coverImageUrl as string, alt: ex.name, ...(ex.eventId ? { eventId: ex.eventId } : { href: `/exhibition/${encodeURIComponent(ex.id)}` }) }));
    if (fromEvents.length > 0) return fromEvents;
    return [{ id: "brand", imageUrl: eventCoverPhotoSources("exhibition").src, alt: "A busy trade show hall. Browse all events", href: "/events" }];
  }, [banners, exhibitions]);

  const upcomingAll = useMemo(() => {
    // An event that is on today belongs here until its last day is over.
    const today = localDateString(new Date());
    return exhibitions
      .filter((ex) => ex.startDate && localDateString(new Date(ex.endDate ?? ex.startDate)) >= today)
      .slice()
      .sort((a, b) => new Date(a.startDate!).getTime() - new Date(b.startDate!).getTime());
  }, [exhibitions]);

  // Real date-bucket filtering on each event's actual startDate.
  const upcoming = useMemo(() => {
    const now = new Date();
    const weekEnd = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, now.getDate());
    const weekend = presetRange("weekend", now);
    const filtered = upcomingAll.filter((ex) => {
      if (upcomingFilter === "all") return true;
      const start = new Date(ex.startDate!);
      if (upcomingFilter === "weekend") {
        return localDateString(start) <= weekend.dateTo && localDateString(new Date(ex.endDate ?? ex.startDate!)) >= weekend.dateFrom;
      }
      if (upcomingFilter === "week") return start <= weekEnd;
      return start <= monthEnd;
    });
    return filtered.slice(0, 6);
  }, [upcomingAll, upcomingFilter]);

  return (
    <div className="min-h-screen bg-background">
      <SeoHead
        title="ExhibitTix | Events in India: Tickets, Stalls and Check-in"
        description="Discover events across India and book tickets. Organizers manage stalls, exhibitors, ticketing and check-in on one platform."
        canonicalUrl="/"
      />
      <Header />
      <main>
        {/* =================== SEARCH, THEN THE BANNER SLIDER =================== */}
        {/* The search comes first: it is what most visitors came for. The banner is pictures only. Organizers request a spot from their dashboard and a platform admin approves it. */}
        <h1 className="sr-only">ExhibitTix: find your next event in India</h1>
        <HomeSearch />
        <HeroBannerSlider slides={slides} />

        {/* =================== DATA-DRIVEN DISCOVERY SECTIONS =================== */}
        {/* One shared loading/error boundary: every section below reads from the same usePublicExhibitions() fetch. */}
        {isError ? (
          <div className="container mx-auto px-4">
            <ErrorState title="Couldn't load events" description="Please try again." onRetry={() => refetch()} />
          </div>
        ) : isLoading ? (
          <div className="container mx-auto px-4 py-16 space-y-4">
            <Skeleton className="h-7 w-64" />
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
              {Array.from({ length: CARD_SKELETON_COUNT }).map((_, i) => (
                <ExhibitionCardSkeleton key={i} />
              ))}
            </div>
          </div>
        ) : exhibitions.length === 0 ? (
          <div className="container mx-auto px-4">
            <EmptyState
              icon={Calendar}
              title="No events live yet"
              description="Check back soon, or browse all events."
              action={
                <Button asChild variant="outline">
                  <Link to="/events">Browse events</Link>
                </Button>
              }
            />
          </div>
        ) : (
          <>
            {/* Upcoming events */}
            {upcomingAll.length > 0 && (
              <Rail
                id="home-upcoming"
                title={
                  <span className="flex items-center gap-2">
                    <CalendarClock className="h-5 w-5 text-primary" aria-hidden="true" />
                    Upcoming events
                  </span>
                }
                seeAllTo="/events"
                actions={
                  <div className="flex gap-1.5" role="group" aria-label="Filter upcoming events by date">
                    {UPCOMING_FILTERS.map((f) => (
                      <button
                        key={f.key}
                        type="button"
                        aria-pressed={upcomingFilter === f.key}
                        onClick={() => setUpcomingFilter(f.key)}
                        className={`min-h-9 shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors ${
                          upcomingFilter === f.key ? "bg-primary text-on-brand" : "border border-border bg-card text-foreground/70 hover:bg-muted hover:text-foreground"
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                }
              >
                {upcoming.length > 0 ? (
                  upcoming.map((ex) => <EventPosterCard key={ex.id} exhibition={ex} />)
                ) : (
                  <li className="w-full">
                    <EmptyState
                      icon={CalendarClock}
                      title="No events in this range"
                      description="Try a wider date range, or explore all upcoming events."
                      action={
                        <Button variant="outline" onClick={() => setUpcomingFilter("all")}>
                          Show all upcoming
                        </Button>
                      }
                    />
                  </li>
                )}
              </Rail>
            )}

            <RecommendedEventsSection />

            {/* Most popular: saves, tickets and registrations, the same order as the "Most popular" sort. */}
            <EventsQueryRail
              id="home-popular"
              title={<span className="flex items-center gap-2"><Flame className="h-5 w-5 text-primary" aria-hidden="true" />Most popular</span>}
              subtitle="What people are saving and booking."
              params={{ sort: "popular" }}
              seeAllTo="/events?sort=popular"
            />

            {/* Free events: at least one free ticket type, the same filter as the "Free" link under the header. */}
            <EventsQueryRail
              id="home-free"
              title={<span className="flex items-center gap-2"><Gift className="h-5 w-5 text-primary" aria-hidden="true" />Free events</span>}
              params={{ price: "free" }}
              seeAllTo="/events?price=free"
              tag="Free"
            />

            {/* Browse by category: big tappable tiles. With one category there is nothing to choose between. */}
            {categories.length > 1 && (
              <Rail id="home-categories" title="Browse by category" seeAllTo="/events">
                {categories.slice(0, 12).map((c) => {
                  const { src, srcSet } = eventCoverPhotoSources(pickEventCoverPhoto(c.label, null));
                  return (
                    <li key={c.value} className="shrink-0 snap-start">
                      <Link
                        to={`/events?category=${encodeURIComponent(c.value)}`}
                        onClick={() => {
                          void trackPersonalizationInteraction({ type: "SEARCH", metadata: { categoryId: c.value, source: "homepage_category" } });
                        }}
                        className="group relative flex h-28 w-44 flex-col justify-end overflow-hidden rounded-xl bg-muted p-3 transition-[transform,box-shadow] duration-fast ease-standard hover:-translate-y-0.5 hover:shadow-md motion-reduce:transform-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:h-32 sm:w-56"
                      >
                        <img src={src} srcSet={srcSet} sizes="224px" alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover transition-transform duration-slow ease-standard group-hover:scale-105 motion-reduce:transform-none" />
                        <span className="absolute inset-0 bg-gradient-to-t from-foreground/80 via-foreground/30 to-transparent" aria-hidden="true" />
                        <span className="relative text-on-brand">
                          <span className="line-clamp-1 block text-sm font-semibold">{c.label}</span>
                          <span className="block text-xs opacity-90">
                            {c.count} event{c.count === 1 ? "" : "s"}
                          </span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </Rail>
            )}

            {/* Popular cities */}
            {cities.length > 0 && (
              <Rail id="home-cities" title="Popular event cities" seeAllTo="/events">
                {cityTiles.map((c) => (
                  <li key={c.value} className="w-36 shrink-0 snap-start sm:w-44">
                    <CityCard city={c.label} slug={c.value} count={c.count} catalog={c.catalog} />
                  </li>
                ))}
              </Rail>
            )}

            <NearbyEventsSection />
          </>
        )}

        {/* =================== PEOPLE: ORGANIZERS AND PERFORMERS =================== */}
        <PopularOrganizersSection />
        <PerformersSection />

        {/* =================== HOW IT WORKS =================== */}
        <Reveal as="section" className="container mx-auto px-4 py-12">
          <h2 className="font-display text-2xl font-semibold text-center mb-8">How it works</h2>
          <ol className="grid gap-4 md:grid-cols-3">
            {HOW_IT_WORKS.map((item, i) => (
              <li key={item.title} className="relative rounded-2xl border border-border bg-card p-6">
                <span className="font-display text-4xl font-semibold text-primary/20" aria-hidden="true">
                  {i + 1}
                </span>
                <div className="mt-2 flex items-center gap-2">
                  <item.icon className="h-5 w-5 text-primary" aria-hidden="true" />
                  <h3 className="font-semibold">{item.title}</h3>
                </div>
                <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">{item.description}</p>
              </li>
            ))}
          </ol>
        </Reveal>

        {/* =================== ORGANIZER CTA =================== */}
        <Reveal as="section" className="container mx-auto px-4 pb-14">
          <div className="gradient-hero rounded-2xl p-6 md:p-10 text-center">
            <h2 className="font-display text-2xl md:text-3xl font-semibold text-on-brand mb-2">Run an event?</h2>
            <p className="text-on-brand max-w-xl mx-auto mb-5">Sell tickets and stalls, and check visitors in, from one place.</p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Button asChild size="lg" variant="secondary">
                <Link to="/organizers">Explore for organizers</Link>
              </Button>
              <Button asChild size="lg" variant="ghost" className="text-on-brand hover:bg-primary-foreground/10 hover:text-on-brand">
                <Link to="/how-exhibitions-work">Learn how it works</Link>
              </Button>
            </div>
            <p className="mt-4 text-sm text-on-brand">
              Already listed? <Link to="/organizer/promotions" className="inline-block py-1 font-medium underline underline-offset-4">Promote your event</Link>
            </p>
          </div>
        </Reveal>
      </main>
      <Footer />
    </div>
  );
};

export default Index;
