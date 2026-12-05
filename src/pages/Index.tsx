import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Calendar, ArrowRight, Search, Ticket, QrCode, Tag, Building2, CalendarClock, Megaphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Reveal } from "@/components/ui/reveal";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import SeoHead from "@/components/SeoHead";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import ExhibitionCard from "@/components/ExhibitionCard";
import { usePublicExhibitions } from "@/hooks/usePublicExhibitions";
import { CityCard } from "@/components/CityCard";
import { usePublicCities } from "@/hooks/usePublicCities";
import { mergeCityTiles } from "@/lib/cityMatch";
import { NearbyEventsSection } from "@/components/home/NearbyEventsSection";
import { RecommendedEventsSection } from "@/components/home/RecommendedEventsSection";
import { VisitorPersonalizationPreferences } from "@/components/home/VisitorPersonalizationPreferences";
import { HeroBannerSlider, type HeroSlide } from "@/components/home/HeroBannerSlider";
import { PopularOrganizersSection } from "@/components/home/PopularOrganizersSection";
import { PerformersSection } from "@/components/home/PerformersSection";
import { useHomeBanners } from "@/hooks/useHomepage";
import { trackPersonalizationInteraction } from "@/hooks/usePersonalization";
import { deriveExhibitionCities, deriveExhibitionCategories } from "@/lib/discovery";
import heroBanner from "@/assets/hero-banner-1920.webp";

type UpcomingFilter = "all" | "week" | "month";

const UPCOMING_FILTERS: { key: UpcomingFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "week", label: "This Week" },
  { key: "month", label: "This Month" },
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
  const { data: banners = [] } = useHomeBanners();

  // Real per-city and per-category counts derived from the live/public exhibitions this page already fetched,
  // shared with the header and listing pages via lib/discovery.ts.
  const cities = useMemo(() => deriveExhibitionCities(exhibitions), [exhibitions]);
  const categories = useMemo(() => deriveExhibitionCategories(exhibitions), [exhibitions]);

  // Landmark photos come from the admin-managed city catalogue, never from event covers.
  const { data: catalog = [] } = usePublicCities();
  const cityTiles = useMemo(() => mergeCityTiles(cities, catalog), [cities, catalog]);

  // "Featured" = the API's own default ordering (most recently published live/public events first), not a made-up popularity signal.
  const featured = useMemo(() => exhibitions.slice(0, 4), [exhibitions]);

  // The slider shows approved banners. Until an organizer has one live, it falls back to the covers of the first
  // featured events, and only if there are none to the plain brand picture, so the top of the page is never empty.
  const slides = useMemo<HeroSlide[]>(() => {
    if (banners.length > 0) return banners.map((b) => ({ id: b.id, imageUrl: b.imageUrl, alt: b.alt, eventId: b.eventId }));
    const fromEvents = exhibitions
      .filter((ex) => !!ex.coverImageUrl)
      .slice(0, 3)
      .map((ex): HeroSlide => ({ id: ex.id, imageUrl: ex.coverImageUrl as string, alt: ex.name, ...(ex.eventId ? { eventId: ex.eventId } : { href: `/exhibition/${encodeURIComponent(ex.id)}` }) }));
    if (fromEvents.length > 0) return fromEvents;
    return [{ id: "brand", imageUrl: heroBanner, alt: "ExhibitTix: exhibitions, trade fairs and conferences across India", href: "/events" }];
  }, [banners, exhibitions]);

  const upcomingAll = useMemo(() => {
    const now = new Date();
    return exhibitions
      .filter((ex) => ex.startDate && new Date(ex.startDate) >= now)
      .slice()
      .sort((a, b) => new Date(a.startDate!).getTime() - new Date(b.startDate!).getTime());
  }, [exhibitions]);

  // Real date-bucket filtering on each event's actual startDate.
  const upcoming = useMemo(() => {
    const now = new Date();
    const weekEnd = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, now.getDate());
    const filtered = upcomingAll.filter((ex) => {
      if (upcomingFilter === "all") return true;
      const start = new Date(ex.startDate!);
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
        {/* =================== BANNER SLIDER =================== */}
        {/* Pictures only. Organizers request a spot from their dashboard and a platform admin approves it. */}
        <h1 className="sr-only">ExhibitTix: find your next event in India</h1>
        <HeroBannerSlider slides={slides} />
        <p className="container mx-auto flex flex-wrap items-center justify-center gap-x-4 gap-y-1 px-4 pt-4 text-sm text-muted-foreground">
          Looking for something specific?
          <Link to="/events" className="inline-flex items-center gap-1 py-2 font-medium text-primary underline-offset-4 hover:underline">
            Browse all events <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </p>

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
                  <Link to="/events">Browse Events</Link>
                </Button>
              }
            />
          </div>
        ) : (
          <>
            {/* Featured Events */}
            <Reveal as="section" className="container mx-auto px-4 py-10">
              <div className="flex items-end justify-between mb-5">
                <div>
                  <h2 className="font-display text-2xl font-semibold">Featured events</h2>
                  <p className="text-muted-foreground text-sm mt-0.5">Discover events worth checking out.</p>
                </div>
                <div className="flex items-center gap-3">
                  <VisitorPersonalizationPreferences />
                  <Link to="/events" className="text-sm text-primary hover:underline flex items-center gap-1 shrink-0 ml-4">
                    View all <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </Link>
                </div>
              </div>
              {/* Phones: swipeable rail so the next card peeks in; wider screens: grid. */}
              <div className="-mx-4 flex snap-x snap-mandatory gap-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:grid sm:grid-cols-2 sm:gap-6 sm:overflow-visible sm:px-0 sm:pb-0 lg:grid-cols-3 xl:grid-cols-4">
                {featured.map((ex) => (
                  <div key={ex.id} className="w-[78%] shrink-0 snap-start sm:w-auto">
                    <ExhibitionCard exhibition={ex} badgeType="Featured" />
                  </div>
                ))}
              </div>
            </Reveal>

            {/* Popular Event Cities: discovery only; the header's location control is where a visitor's city is set. */}
            {cities.length > 0 && (
              <Reveal as="section" className="container mx-auto px-4 py-10">
                <div className="flex items-end justify-between mb-5">
                  <div>
                    <h2 className="font-display text-2xl font-semibold">Popular event cities</h2>
                    <p className="text-muted-foreground text-sm mt-0.5">Explore events across India.</p>
                  </div>
                  <Link to="/events" className="text-sm text-primary hover:underline flex items-center gap-1 shrink-0 ml-4">
                    View all <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </Link>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3 sm:gap-4">
                  {cityTiles.map((c) => (
                    <CityCard key={c.value} city={c.label} slug={c.value} count={c.count} catalog={c.catalog} />
                  ))}
                </div>
              </Reveal>
            )}

            <RecommendedEventsSection />

            {/* Explore by Category */}
            {categories.length > 0 && (
              <Reveal as="section" className="container mx-auto px-4 py-10">
                <div className="flex items-end justify-between mb-5">
                  <div>
                    <h2 className="font-display text-2xl font-semibold">Explore by category</h2>
                    <p className="text-muted-foreground text-sm mt-0.5">Find events based on what interests you.</p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-3">
                  {categories.slice(0, 9).map((c) => (
                    <Link
                      key={c.value}
                      to={`/events?category=${encodeURIComponent(c.value)}`}
                      onClick={() => {
                        void trackPersonalizationInteraction({ type: "SEARCH", metadata: { categoryId: c.value, source: "homepage_category" } });
                      }}
                      className="flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-sm font-medium transition-[colors,transform,box-shadow] duration-fast ease-standard hover:-translate-y-0.5 hover:border-primary hover:text-primary hover:shadow-md motion-reduce:transform-none"
                    >
                      <Tag className="w-4 h-4" aria-hidden="true" />
                      {c.label}
                      <span className="text-muted-foreground text-xs">({c.count})</span>
                    </Link>
                  ))}
                  {categories.length > 9 && (
                    <Link to="/events" className="flex items-center gap-1 px-4 py-2.5 rounded-xl text-sm font-medium text-primary hover:underline">
                      View all <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </Link>
                  )}
                </div>
              </Reveal>
            )}

            {/* Upcoming Events */}
            {upcomingAll.length > 0 && (
              <Reveal as="section" className="container mx-auto px-4 py-10">
                <div className="flex flex-wrap items-end justify-between gap-4 mb-5">
                  <div>
                    <h2 className="font-display text-2xl font-semibold flex items-center gap-2">
                      <CalendarClock className="w-5 h-5 text-primary" aria-hidden="true" />
                      Upcoming events
                    </h2>
                    <p className="text-muted-foreground text-sm mt-0.5">Discover what's coming up next.</p>
                  </div>
                  <div className="flex gap-1.5" role="group" aria-label="Filter upcoming events by date">
                    {UPCOMING_FILTERS.map((f) => (
                      <button
                        key={f.key}
                        type="button"
                        aria-pressed={upcomingFilter === f.key}
                        onClick={() => setUpcomingFilter(f.key)}
                        className={`px-3.5 py-2 rounded-lg text-sm font-medium transition-colors min-h-[36px] ${
                          upcomingFilter === f.key ? "bg-primary text-on-brand" : "bg-card border border-border text-foreground/70 hover:text-foreground hover:bg-muted"
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>
                {upcoming.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
                    {upcoming.map((ex) => (
                      <ExhibitionCard key={ex.id} exhibition={ex} />
                    ))}
                  </div>
                ) : (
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
                )}
              </Reveal>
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
          <div className="gradient-hero rounded-2xl p-8 md:p-12 text-center">
            <Building2 className="w-10 h-10 text-on-brand mx-auto mb-4" aria-hidden="true" />
            <h2 className="font-display text-2xl md:text-3xl font-semibold text-on-brand mb-3">Run an event?</h2>
            <p className="text-on-brand max-w-xl mx-auto mb-6">
              Create events, manage stalls and exhibitors, sell tickets and check in visitors from one platform. Want more eyes on it? Request a spot in the banner at the top of this page.
            </p>
            <div className="flex flex-wrap justify-center gap-3">
              <Button asChild size="lg" variant="secondary">
                <Link to="/organizers">Explore for Organizers</Link>
              </Button>
              <Button asChild size="lg" variant="ghost" className="text-on-brand hover:bg-primary-foreground/10 hover:text-on-brand">
                <Link to="/how-exhibitions-work">Learn How It Works</Link>
              </Button>
              <Button asChild size="lg" variant="ghost" className="text-on-brand hover:bg-primary-foreground/10 hover:text-on-brand">
                <Link to="/organizer/promotions" className="inline-flex items-center gap-2">
                  <Megaphone className="h-4 w-4" aria-hidden="true" />
                  Feature your event
                </Link>
              </Button>
            </div>
          </div>
        </Reveal>
      </main>
      <Footer />
    </div>
  );
};

export default Index;
