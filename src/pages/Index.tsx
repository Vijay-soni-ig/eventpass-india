import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Calendar, CalendarClock, QrCode, Search, Ticket } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import SeoHead from "@/components/SeoHead";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { CityCard } from "@/components/CityCard";
import { BrandsSection } from "@/components/home/BrandsSection";
import { CrowdReviews } from "@/components/home/CrowdReviews";
import { DayPicker } from "@/components/home/DayPicker";
import { HeroBannerSlider, type HeroSlide } from "@/components/home/HeroBannerSlider";
import { HomeEventCard } from "@/components/home/HomeEventCard";
import { HomeSection, SWIPE_ROW } from "@/components/home/HomeSection";
import { MoodTiles } from "@/components/home/MoodTiles";
import { NextTicketCard } from "@/components/home/NextTicketCard";
import { PerformersSection } from "@/components/home/PerformersSection";
import { PopularOrganizersSection } from "@/components/home/PopularOrganizersSection";
import { RecommendedEventsSection } from "@/components/home/RecommendedEventsSection";
import { TopFive } from "@/components/home/TopFive";
import { WeekendPlanSignup } from "@/components/home/WeekendPlanSignup";
import { useCity } from "@/hooks/useCityContext";
import { useHomeBanners, useHomeSections } from "@/hooks/useHomepage";
import { usePublicCities } from "@/hooks/usePublicCities";
import { usePublicEvents } from "@/hooks/usePublicEvents";
import { mapPublicEventToExhibition, usePublicExhibitions } from "@/hooks/usePublicExhibitions";
import { mergeCityTiles } from "@/lib/cityMatch";
import { deriveExhibitionCities } from "@/lib/discovery";
import { eventCoverPhotoSources } from "@/lib/eventCoverPhoto";
import { ticketPriceLabel } from "@/lib/eventLabels";
import { comingEvents, eventsWhen, firstUsefulFilter, whenListPath, type WhenFilter } from "@/lib/homePage";
import { cn } from "@/lib/utils";

const WHEN_FILTERS: { key: WhenFilter; label: string }[] = [
  { key: "weekend", label: "This weekend" },
  { key: "week", label: "This week" },
  { key: "month", label: "This month" },
  { key: "all", label: "All" },
];

const WHEN_HEADING: Record<WhenFilter, string> = {
  weekend: "What are you doing this weekend?",
  week: "What are you doing this week?",
  month: "What are you doing this month?",
  all: "What are you doing next?",
};

// One short "how it works" for visitors. Everything it says maps to something that ships: search and filters
// (Discover), online payment, QR tickets and scanner check-in. No counts or satisfaction claims.
const HOW_IT_WORKS = [
  { icon: Search, title: "Find it", description: "Search by city, mood or date." },
  { icon: Ticket, title: "Book it", description: "Pay safely and get your ticket at once." },
  { icon: QrCode, title: "Walk in", description: "Show the QR code on your phone. Nothing to print." },
];

const CARD_SKELETON_COUNT = 5;
/** How many events the first row holds before "See all": two lines of five on a computer. */
const ROW_LIMIT = 10;
/** Six cities fill one line; the rest are in the city menu and on the events page. */
const CITY_LIMIT = 6;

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
  const [chosenWhen, setChosenWhen] = useState<WhenFilter | null>(null);
  const { data: exhibitions = [], isLoading, isError, refetch } = usePublicExhibitions();
  const { city: visitorCity } = useCity();
  const { data: banners = [] } = useHomeBanners(visitorCity);
  const { data: sections } = useHomeSections(visitorCity);

  // Real per-city counts derived from the live/public exhibitions this page already fetched.
  const cities = useMemo(() => deriveExhibitionCities(exhibitions), [exhibitions]);

  // Landmark photos come from the admin-managed city catalogue, never from event covers.
  const { data: catalog = [] } = usePublicCities();
  const cityTiles = useMemo(() => mergeCityTiles(cities, catalog), [cities, catalog]);

  // The slider shows approved banners. Until an organizer has one live, it falls back to the newest events with a cover,
  // and only if there are none to the plain brand picture, so the top of the page is never empty.
  const slides = useMemo<HeroSlide[]>(() => {
    if (banners.length > 0) {
      return banners.map((b) => ({
        id: b.id, imageUrl: b.imageUrl, alt: b.alt, eventId: b.eventId, sponsored: b.sponsored, bannerId: b.id, tag: "Featured this week",
        event: { title: b.title, startDate: b.startDate ?? null, venue: b.venue ?? null, city: b.city ?? null, price: ticketPriceLabel(b.ticketSummary)?.text ?? null },
      }));
    }
    const fromEvents = exhibitions
      .filter((ex) => !!ex.coverImageUrl)
      .slice(0, 3)
      .map((ex): HeroSlide => ({
        id: ex.id, imageUrl: ex.coverImageUrl as string, alt: "", tag: "Just added",
        event: { title: ex.name, startDate: ex.startDate, venue: ex.venue, city: ex.city, price: ticketPriceLabel(ex.card?.tickets)?.text ?? null },
        ...(ex.eventId ? { eventId: ex.eventId } : { href: `/exhibition/${encodeURIComponent(ex.id)}` }),
      }));
    if (fromEvents.length > 0) return fromEvents;
    return [{ id: "brand", imageUrl: eventCoverPhotoSources("exhibition").src, alt: "", href: "/events" }];
  }, [banners, exhibitions]);

  // The first row follows the city chosen in the header. A city with nothing on yet shows what is on elsewhere, and says so.
  const inCity = usePublicEvents({ city: visitorCity ?? undefined, when: "upcoming", sort: "soonest", page: 1, limit: 50 }, !!visitorCity);
  const cityEvents = useMemo(() => (visitorCity ? comingEvents((inCity.data?.events ?? []).map(mapPublicEventToExhibition)) : []), [visitorCity, inCity.data]);
  const showsCity = cityEvents.length > 0;
  const cityIsEmpty = !!visitorCity && inCity.isSuccess && !showsCity;
  const coming = useMemo(() => (showsCity ? cityEvents : comingEvents(exhibitions)), [showsCity, cityEvents, exhibitions]);
  const when = chosenWhen ?? firstUsefulFilter(coming);
  const row = useMemo(() => eventsWhen(coming, when).slice(0, ROW_LIMIT), [coming, when]);

  return (
    <div className="min-h-screen bg-background">
      <SeoHead
        title="ExhibitTix | Events in India: Tickets, Stalls and Check-in"
        description="Discover events across India and book tickets. Organizers manage stalls, exhibitors, ticketing and check-in on one platform."
        canonicalUrl="/"
      />
      <Header />
      <main>
        {/* The search is in the header, as on every page, so the banner comes first here. Organizers request a
            spot from their dashboard and a platform admin approves it. */}
        <h1 className="sr-only">ExhibitTix: find your next event in India</h1>
        <HeroBannerSlider slides={slides} />
        <NextTicketCard />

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
            {sections && <MoodTiles categories={sections.categories} surprise={coming} />}

            {coming.length > 0 && (
              <HomeSection
                id="home-upcoming"
                title={WHEN_HEADING[when]}
                subtitle={cityIsEmpty ? `Nothing in ${visitorCity} yet. This is what is on in other cities.` : showsCity ? `In ${visitorCity}.` : undefined}
                link={{ to: whenListPath(when, showsCity ? visitorCity : null), label: "See all", about: "events" }}
                actions={
                  <div className="flex gap-1.5" role="group" aria-label="Choose when">
                    {WHEN_FILTERS.map((f) => (
                      <button
                        key={f.key}
                        type="button"
                        aria-pressed={when === f.key}
                        onClick={() => setChosenWhen(f.key)}
                        className={`min-h-9 shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors ${
                          when === f.key ? "bg-foreground text-background" : "border border-border bg-card text-foreground/70 hover:bg-muted hover:text-foreground"
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                }
              >
                {row.length > 0 ? (
                  // A new list starts at its first card; without the key the phone keeps the old swipe position.
                  <ul key={`${when}-${showsCity ? visitorCity : ""}`} className={cn(SWIPE_ROW, "md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5")}>
                    {row.map((ex) => <HomeEventCard key={ex.id} event={ex} />)}
                  </ul>
                ) : (
                  <EmptyState
                    icon={CalendarClock}
                    title="Nothing on in these days"
                    description="Try a wider range, or see everything that is coming up."
                    action={<Button variant="outline" onClick={() => setChosenWhen("all")}>Show all events</Button>}
                  />
                )}
              </HomeSection>
            )}

            {sections && <DayPicker days={sections.days} />}
            {sections && <TopFive top={sections.top} />}
            <RecommendedEventsSection />

            {/* One city is no choice, so the row is left out then. */}
            {cities.length > 1 && (
              <HomeSection id="home-cities" title="Going somewhere?" link={{ to: "/events", label: "See all cities" }}>
                <ul className={cn(SWIPE_ROW, "md:grid-cols-3 lg:grid-cols-6")}>
                  {cityTiles.slice(0, CITY_LIMIT).map((c) => (
                    <li key={c.value} className="w-36 shrink-0 snap-start md:w-auto">
                      <CityCard city={c.label} slug={c.value} count={c.count} catalog={c.catalog} />
                    </li>
                  ))}
                </ul>
              </HomeSection>
            )}
            {sections && <BrandsSection brands={sections.brands} />}
          </>
        )}

        {/* =================== PEOPLE: ORGANIZERS AND PERFORMERS =================== */}
        <PopularOrganizersSection />
        <PerformersSection />
        {sections && <CrowdReviews reviews={sections.reviews} />}

        {/* =================== HOW IT WORKS =================== */}
        <HomeSection id="home-how" title="Three taps and you're in" panelClassName="bg-sun-soft text-sun-foreground">
          <ol className="grid gap-5 md:grid-cols-3 md:gap-8">
            {HOW_IT_WORKS.map((item) => (
              <li key={item.title} className="flex items-start gap-3.5">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-sun"><item.icon className="h-5 w-5" aria-hidden="true" /></span>
                <div>
                  <h3 className="font-semibold">{item.title}</h3>
                  <p className="mt-0.5 text-sm">{item.description}</p>
                </div>
              </li>
            ))}
          </ol>
          <p className="mt-5 text-sm">
            Payments go through Razorpay&apos;s secure checkout. A question about a ticket or a refund?{" "}
            <Link to="/help" className="font-medium underline underline-offset-4">Visit the help center</Link>
          </p>
        </HomeSection>

        {/* =================== ORGANIZER CTA =================== */}
        <section className="container mx-auto px-4 pt-9 sm:pt-12" aria-labelledby="home-organizers-heading">
          <div className="gradient-hero flex items-center justify-between gap-8 overflow-hidden rounded-3xl p-6 text-on-brand md:p-10">
            <div>
              <h2 id="home-organizers-heading" className="font-display text-2xl font-semibold md:text-3xl">Got an event? Fill the hall.</h2>
              <p className="mt-2 max-w-xl">Sell tickets and stalls, and check visitors in, from one place.</p>
              <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
                <Button asChild size="lg" className="bg-on-brand text-brand-navy hover:bg-on-brand/90">
                  <Link to="/organizers">Explore for organizers</Link>
                </Button>
                <Link to="/how-exhibitions-work" className="inline-flex min-h-11 items-center font-medium underline underline-offset-4">Learn how it works</Link>
              </div>
              <p className="mt-3 text-sm">
                Already listed? <Link to="/organizer/promotions" className="inline-block py-1 font-medium underline underline-offset-4">Promote your event</Link>
              </p>
            </div>
            <div className="mr-4 hidden -rotate-6 font-display font-semibold lg:flex" aria-hidden="true">
              <div className="w-52 rounded-2xl border-r-2 border-dashed border-on-brand/60 bg-tile-1 p-5">
                ADMIT ONE
                <span className="mt-1 block font-body text-sm font-normal">You, and everyone you invite</span>
              </div>
              <div className="flex w-24 items-center justify-center rounded-2xl bg-tile-1"><QrCode className="h-12 w-12" /></div>
            </div>
          </div>
        </section>

        <WeekendPlanSignup city={visitorCity} />
      </main>
      <Footer />
    </div>
  );
};

export default Index;
