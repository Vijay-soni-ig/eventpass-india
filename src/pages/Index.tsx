import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Search, Calendar, MapPin, ArrowRight, Shield, Smartphone, QrCode, Tag, Building2, CalendarClock, History, Ticket } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Reveal } from "@/components/ui/reveal";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import SeoHead from "@/components/SeoHead";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import ExhibitionCard from "@/components/ExhibitionCard";
import { usePublicExhibitions } from "@/hooks/usePublicExhibitions";
import { useCity } from "@/hooks/useCityContext";
import { CityCard } from "@/components/CityCard";
import { usePublicCities } from "@/hooks/usePublicCities";
import { mergeCityTiles } from "@/lib/cityMatch";
import { NearbyEventsSection } from "@/components/home/NearbyEventsSection";
import { RecommendedEventsSection } from "@/components/home/RecommendedEventsSection";
import { VisitorPersonalizationPreferences } from "@/components/home/VisitorPersonalizationPreferences";
import { trackPersonalizationInteraction } from "@/hooks/usePersonalization";
import { deriveExhibitionCities, deriveExhibitionCategories } from "@/lib/discovery";
import heroBanner from "@/assets/hero-banner-1920.webp";
import heroBannerSmall from "@/assets/hero-banner-960.webp";

const RECENT_SEARCHES_KEY = "exhibittix:recent-searches";
const MAX_RECENT_SEARCHES = 5;

function readRecentSearches(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_SEARCHES_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function pushRecentSearch(term: string) {
  try {
    const existing = readRecentSearches().filter((t) => t.toLowerCase() !== term.toLowerCase());
    const next = [term, ...existing].slice(0, MAX_RECENT_SEARCHES);
    window.localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
  } catch {
    // localStorage unavailable — recent searches simply won't persist this session.
  }
}

type UpcomingFilter = "all" | "week" | "month";

const UPCOMING_FILTERS: { key: UpcomingFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "week", label: "This Week" },
  { key: "month", label: "This Month" },
];

// Real platform capabilities only — no unverified claims (no user/exhibition
// counts, no satisfaction percentages). Each of these maps to a feature that
// actually ships: search/filter (Discover + ExhibitionListing), Razorpay/mock
// payments (paymentService.ts), QR ticket issuance, and the scanner check-in
// flow verified end-to-end in UI-01D.
const WHY_EXHIBITTIX = [
  { icon: Search, title: "Discover Events", description: "Search and filter by city, category and date to find events worth attending." },
  { icon: Shield, title: "Secure Payments", description: "Pay online and get instant, verified booking confirmation." },
  { icon: Smartphone, title: "Digital QR Tickets", description: "Your ticket lives on your phone — nothing to print." },
  { icon: QrCode, title: "Easy Check-in", description: "Scan your QR code at the venue and you're in." },
];

const HOW_IT_WORKS = [
  { icon: Search, title: "Find an event", description: "Search by city, category or date and open the event page for the schedule, venue and ticket prices." },
  { icon: Ticket, title: "Book your ticket", description: "Pay online. Your confirmation arrives straight away and your ticket is saved in your account." },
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
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState("");
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [recentSearches, setRecentSearches] = useState<string[]>(readRecentSearches);
  const [upcomingFilter, setUpcomingFilter] = useState<UpcomingFilter>("all");
  // The single shared location context (see useCityContext.tsx) — the
  // header's city control is the only place this is ever *set*; the
  // homepage only reads it, for the hero's context line and to carry it
  // into any search this page submits.
  const { city } = useCity();
  const { data: exhibitions = [], isLoading, isError, refetch } = usePublicExhibitions();

  // Real per-city and per-category counts derived from the live/public
  // exhibitions this page already fetched — never a hardcoded list. Only
  // values that actually have at least one live exhibition ever appear.
  // UI-02A: shared with the header/listing pages via lib/discovery.ts so
  // every surface uses the same derivation/normalization semantics.
  const cities = useMemo(() => deriveExhibitionCities(exhibitions), [exhibitions]);
  const categories = useMemo(() => deriveExhibitionCategories(exhibitions), [exhibitions]);

  // Landmark photos come from the admin-managed city catalogue, never from
  // event covers. Spellings of one city ("Bangalore"/"Bengaluru") become one tile.
  const { data: catalog = [] } = usePublicCities();
  const cityTiles = useMemo(() => mergeCityTiles(cities, catalog), [cities, catalog]);

  // "Featured" = the API's own default ordering (most recently published
  // live/public exhibitions first, see server/src/routes/public.ts) — not a
  // fabricated popularity signal. The badge reflects real section placement,
  // nothing more.
  const featured = useMemo(() => exhibitions.slice(0, 4), [exhibitions]);

  // Real upcoming exhibitions: filtered/sorted by each exhibition's actual
  // startDate, computed client-side from the same small already-fetched
  // dataset (this feed has no server-side date filtering — see public.ts's
  // own comment that it's an intentionally narrow homepage teaser, with
  // /discover as the real filterable engine for anything larger).
  const upcomingAll = useMemo(() => {
    const now = new Date();
    return exhibitions
      .filter((ex) => ex.startDate && new Date(ex.startDate) >= now)
      .slice()
      .sort((a, b) => new Date(a.startDate!).getTime() - new Date(b.startDate!).getTime());
  }, [exhibitions]);

  // Real date-bucket filtering on each exhibition's actual startDate — no
  // fabricated "trending"/"popularity" signal, since no view/booking-count
  // data exists to back one (see report).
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

  const runSearch = (term: string, categoryOverride?: string) => {
    const params = new URLSearchParams();
    const trimmed = term.trim();
    if (trimmed) {
      params.set("search", trimmed);
      void trackPersonalizationInteraction({ type: "SEARCH", metadata: { query: trimmed, source: "homepage" } });
      pushRecentSearch(trimmed);
      setRecentSearches(readRecentSearches());
    }
    if (categoryOverride) {
      params.set("category", categoryOverride);
      void trackPersonalizationInteraction({ type: "SEARCH", metadata: { categoryId: categoryOverride, source: "homepage_category" } });
    }
    // Preserves the single shared location context — never a second,
    // competing city choice made from this form (see useCityContext.tsx).
    if (city) params.set("city", city);
    setShowSuggestions(false);
    navigate(`/events?${params.toString()}`);
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    runSearch(searchQuery);
  };

  return (
    <div className="min-h-screen bg-background">
      <SeoHead
        title="ExhibitTix | Events in India: Tickets, Stalls and Check-in"
        description="Discover events across India and book tickets. Organizers manage stalls, exhibitors, ticketing and check-in on one platform."
        canonicalUrl="/"
      />
      <Header />
      <main>

      {/* =================== HERO + SEARCH =================== */}
      <section className="relative overflow-hidden">
        <div className="absolute inset-0">
          <img src={heroBanner} srcSet={`${heroBannerSmall} 960w, ${heroBanner} 1920w`} sizes="100vw" width={1920} height={1080} alt="" className="w-full h-full object-cover" fetchPriority="high" aria-hidden="true" />
          <div className="absolute inset-0 bg-gradient-to-b from-foreground/70 via-foreground/50 to-background" />
        </div>
        <div className="relative container mx-auto px-4 pt-14 pb-20 md:pt-20 md:pb-28">
          <h1 className="font-display text-3xl md:text-5xl font-semibold text-background text-center max-w-3xl mx-auto mb-3">
            Find your next event in India
          </h1>
          <p className="text-background/80 text-center max-w-xl mx-auto mb-6">
            Exhibitions, trade fairs, conferences and workshops in your city. Book tickets online and walk in with a QR code.
          </p>

          <div className="max-w-2xl mx-auto">
            <form
              onSubmit={handleSearch}
              className="relative bg-card rounded-2xl shadow-lg p-3 flex flex-col sm:flex-row gap-2"
            >
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
                <Input
                  type="search"
                  placeholder="Search events or categories"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onFocus={() => setShowSuggestions(true)}
                  onBlur={() => setShowSuggestions(false)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setShowSuggestions(false);
                  }}
                  aria-label="Search events, categories, or keywords"
                  maxLength={200}
                  className="pl-9 h-11"
                />

                {/* Lightweight local suggestions — real recent searches (this
                    browser only) and real categories with live exhibitions.
                    No fabricated "popular exhibitions" ranking: there's no
                    view/booking-count data to back one. */}
                {showSuggestions && (recentSearches.length > 0 || categories.length > 0) && (
                  <div
                    role="listbox"
                    aria-label="Search suggestions"
                    className="absolute left-0 right-0 top-full mt-2 bg-card border border-border rounded-xl shadow-lg p-3 text-left z-20 max-h-80 overflow-y-auto"
                    // Keeps the panel open long enough for a click on one of
                    // its own options to register before the input's blur
                    // would otherwise close it first.
                    onMouseDown={(e) => e.preventDefault()}
                  >
                    {recentSearches.length > 0 && (
                      <div className="mb-3">
                        <p className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1.5">
                          <History className="w-3.5 h-3.5" aria-hidden="true" />
                          Recent searches
                        </p>
                        <ul>
                          {recentSearches.map((term) => (
                            <li key={term}>
                              <button
                                type="button"
                                className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-muted text-sm text-foreground"
                                onClick={() => {
                                  setSearchQuery(term);
                                  runSearch(term);
                                }}
                              >
                                {term}
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {categories.length > 0 && (
                      <div>
                        <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1.5">
                          Popular categories
                        </p>
                        <ul className="flex flex-wrap gap-2">
                          {categories.slice(0, 6).map((c) => (
                            <li key={c.value}>
                              <button
                                type="button"
                                className="px-3 py-1.5 rounded-full border border-border text-sm hover:border-primary hover:text-primary transition-colors"
                                onClick={() => runSearch("", c.value)}
                              >
                                {c.label}
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>
              <Button type="submit" size="lg" className="sm:w-auto">
                Search
              </Button>
            </form>

            {categories.length > 0 && (
              <ul className="mt-4 flex flex-wrap justify-center gap-2" aria-label="Quick categories">
                {categories.slice(0, 5).map((c) => (
                  <li key={c.value}>
                    <Link
                      to={`/events?category=${encodeURIComponent(c.value)}`}
                      className="inline-flex min-h-9 items-center rounded-full border border-background/40 bg-background/10 px-3.5 text-sm font-medium text-background backdrop-blur transition-colors duration-fast ease-standard hover:bg-background/25"
                    >
                      {c.label}
                    </Link>
                  </li>
                ))}
              </ul>
            )}

            {/* Read-only location context — the header's city control is the
                one place this is ever changed (see useCityContext.tsx). No
                second selector here. */}
            <p className="flex items-center justify-center gap-1.5 text-background/80 text-sm mt-4">
              <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
              {city ? `Showing events near ${city}` : "Showing events across all cities"}
            </p>
            <p className="text-center mt-1">
              <Link to="/events" className="inline-flex items-center gap-1 py-2 text-sm font-medium text-background underline underline-offset-4 hover:text-background/80">
                Browse all events <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            </p>
          </div>
        </div>
      </section>

      {/* =================== DATA-DRIVEN DISCOVERY SECTIONS =================== */}
      {/* One shared loading/error boundary — every section below reads from
          the same single usePublicExhibitions() fetch, so there's exactly
          one real failure mode to handle, not independent per-section ones.
          Sections above/below this block (hero, Why ExhibitTix, organizer
          CTA) are static and always render regardless. */}
      {isError ? (
        <div className="container mx-auto px-4">
          <ErrorState
            title="Couldn't load events"
            description="Please try again."
            onRetry={() => refetch()}
          />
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

          {/* Popular Event Cities — discovery only. The header's own location
              control (see useCityContext.tsx) is the sole place a visitor's
              current city context is *set*; clicking one of these just
              navigates to that city's real listing, same as any other link. */}
          {cities.length > 0 && (
            <Reveal as="section" className="container mx-auto px-4 py-10">
              <div className="flex items-end justify-between mb-5">
                <div>
                  <h2 className="font-display text-2xl font-semibold">Popular event cities</h2>
                  <p className="text-muted-foreground text-sm mt-0.5">
                    Explore events across India.
                  </p>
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
                  <p className="text-muted-foreground text-sm mt-0.5">Find exhibitions based on what interests you.</p>
                </div>
              </div>
              <div className="flex flex-wrap gap-3">
                {categories.slice(0, 9).map((c) => (
                  <Link
                    key={c.value}
                    to={`/events?category=${encodeURIComponent(c.value)}`}
                    onClick={() => { void trackPersonalizationInteraction({ type: "SEARCH", metadata: { categoryId: c.value, source: "homepage_category" } }); }}
                    className="flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-sm font-medium transition-[colors,transform,box-shadow] duration-fast ease-standard hover:-translate-y-0.5 hover:border-primary hover:text-primary hover:shadow-md motion-reduce:transform-none"
                  >
                    <Tag className="w-4 h-4" aria-hidden="true" />
                    {c.label}
                    <span className="text-muted-foreground text-xs">({c.count})</span>
                  </Link>
                ))}
                {categories.length > 9 && (
                  <Link
                    to="/events"
                    className="flex items-center gap-1 px-4 py-2.5 rounded-xl text-sm font-medium text-primary hover:underline"
                  >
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
                        upcomingFilter === f.key
                          ? "bg-primary text-on-brand"
                          : "bg-card border border-border text-foreground/70 hover:text-foreground hover:bg-muted"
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

      {/* =================== HOW IT WORKS =================== */}
      <Reveal as="section" className="container mx-auto px-4 py-12">
        <h2 className="font-display text-2xl font-semibold text-center mb-8">How it works</h2>
        <ol className="grid gap-4 md:grid-cols-3">
          {HOW_IT_WORKS.map((item, i) => (
            <li key={item.title} className="relative rounded-2xl border border-border bg-card p-6">
              <span className="font-display text-4xl font-semibold text-primary/20" aria-hidden="true">{i + 1}</span>
              <div className="mt-2 flex items-center gap-2">
                <item.icon className="h-5 w-5 text-primary" aria-hidden="true" />
                <h3 className="font-semibold">{item.title}</h3>
              </div>
              <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">{item.description}</p>
            </li>
          ))}
        </ol>
      </Reveal>

      {/* =================== WHY EXHIBITTIX =================== */}
      <Reveal as="section" className="container mx-auto px-4 pb-12">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {WHY_EXHIBITTIX.map((item) => (
            <div key={item.title} className="flex flex-col items-center text-center gap-2 p-4">
              <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
                <item.icon className="w-5 h-5 text-primary" aria-hidden="true" />
              </div>
              <h3 className="font-semibold text-sm">{item.title}</h3>
              <p className="text-xs text-muted-foreground leading-relaxed">{item.description}</p>
            </div>
          ))}
        </div>
      </Reveal>

      {/* =================== ORGANIZER CTA =================== */}
      <Reveal as="section" className="container mx-auto px-4 pb-14">
        <div className="gradient-hero rounded-2xl p-8 md:p-12 text-center">
          <Building2 className="w-10 h-10 text-on-brand mx-auto mb-4" aria-hidden="true" />
          <h2 className="font-display text-2xl md:text-3xl font-semibold text-on-brand mb-3">
            Run an event?
          </h2>
          <p className="text-on-brand max-w-xl mx-auto mb-6">
            Create events, manage stalls and exhibitors, sell tickets, check in visitors and track event results from one platform.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <Button asChild size="lg" variant="secondary">
              <Link to="/organizers">Explore for Organizers</Link>
            </Button>
            <Button asChild size="lg" variant="ghost" className="text-on-brand hover:bg-primary-foreground/10 hover:text-on-brand">
              <Link to="/how-exhibitions-work">Learn How It Works</Link>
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
