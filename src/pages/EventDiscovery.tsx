import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Calendar, Search, SlidersHorizontal, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { AssistantLink } from "@/components/AssistantLink";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { DateFilter } from "@/components/events/DateFilter";
import { QuickFilters } from "@/components/events/QuickFilters";
import { EventListCard } from "@/components/events/EventListCard";
import { usePublicLandingLinks } from "@/hooks/usePublicLanding";
import { landingPath } from "@/lib/landingPaths";
import { usePublicEventCategories, usePublicEventCities, usePublicEventFormats, usePublicEventLanguages, usePublicEvents, type PublicEventSort } from "@/hooks/usePublicEvents";
import SeoHead from "@/components/SeoHead";
import StructuredData from "@/components/StructuredData";
import { EVENT_TYPE_LABELS, eventCountLabel, eventTypeLabel } from "@/lib/eventLabels";
import { ATTENDANCE_FILTERS } from "@/lib/attendanceMode";

// EXHIBITION is the platform's core event type and must stay filterable here (/exhibitions renders this page too).
const EVENT_TYPES = ["ALL", ...Object.keys(EVENT_TYPE_LABELS)];
const PAGE_SIZE = 20;

const SORT_OPTIONS: Array<{ value: PublicEventSort; label: string }> = [
  { value: "soonest", label: "Soonest" },
  { value: "newest", label: "Newest" },
  { value: "title", label: "Event name" },
  { value: "price-low", label: "Price: Low to High" },
  { value: "price-high", label: "Price: High to Low" },
  { value: "popular", label: "Most popular" },
  { value: "rating", label: "Top rated" },
];

export default function EventDiscovery() {
  const [params, setParams] = useSearchParams();
  // 001E compatibility: legacy /exhibitions URLs used `search` and `category`.
  // Accept those aliases so existing homepage links and bookmarks keep working
  // while the Universal Event API remains the canonical read model.
  const q = params.get("q") ?? params.get("search") ?? "";
  const eventType = params.get("eventType") ?? "";
  const city = params.get("city") ?? "";
  const categoryId = params.get("categoryId") ?? params.get("category") ?? "";
  const genreId = params.get("genreId") ?? "";
  const languageId = params.get("languageId") ?? "";
  const formatId = params.get("formatId") ?? "";
  // An unknown value in the address bar (an old link, a typo) is ignored instead of failing the list.
  const attendance = ATTENDANCE_FILTERS.find((option) => option.value === params.get("attendance"))?.value ?? "";
  const dateFrom = params.get("dateFrom") ?? "";
  const dateTo = params.get("dateTo") ?? "";
  const free = params.get("price") === "free";
  const rated = params.get("rated") === "4";
  // An unknown sort in the address bar (an old link, a typo) falls back to Soonest instead of failing the list.
  const sort = SORT_OPTIONS.find((option) => option.value === params.get("sort"))?.value ?? "soonest";
  // Finished events stay reachable: "Past events" lists them, most recent first.
  const when: "upcoming" | "past" = params.get("when") === "past" ? "past" : "upcoming";
  const page = Math.max(1, Number(params.get("page")) || 1);
  const [search, setSearch] = useState(q);
  // On a phone the filters fold behind one button, so the first events show without scrolling past seven dropdowns.
  const [filtersOpen, setFiltersOpen] = useState(false);

  const landingLinks = usePublicLandingLinks().data;
  const categoriesQuery = usePublicEventCategories();
  const languages = usePublicEventLanguages().data ?? [];
  const formats = usePublicEventFormats().data ?? [];
  const categories = categoriesQuery.data?.categories ?? [];
  const citiesQuery = usePublicEventCities();
  const cityOptions = useMemo(() => {
    const list = (citiesQuery.data ?? []).map((c) => ({ value: c.city, label: c.city, hint: String(c.count) }));
    // A city in the address bar that has no events right now should still show as chosen.
    if (city && !list.some((o) => o.value.toLowerCase() === city.toLowerCase())) list.unshift({ value: city, label: city, hint: "0" });
    return list;
  }, [citiesQuery.data, city]);
  const categoryOptions = useMemo(() => categories.map((c) => ({ value: c.id, label: c.name })), [categories]);
  // Genres of the chosen category; the Genre filter shows only when it has some.
  const genres = categories.find((c) => c.id === categoryId)?.genres ?? [];

  const query = usePublicEvents({ q: q || undefined, eventType: eventType || undefined, categoryId: categoryId || undefined, genreId: genreId || undefined, languageId: languageId || undefined, formatId: formatId || undefined, attendance: attendance || undefined, city: city || undefined, dateFrom: dateFrom || undefined, dateTo: dateTo || undefined, price: free ? "free" : undefined, rated: rated ? "4" : undefined, sort, when, page, limit: PAGE_SIZE });
  const total = query.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const isSeoLanding = Boolean((eventType || city || categoryId) && !dateFrom && !dateTo && !q && !free && !rated && !genreId && !languageId && !formatId && !attendance && when === "upcoming");
  // The bare first page of the list is the main discovery page and is in the sitemap, so it is indexable.
  // Any filter, search, sort, past view or later page is a thin or duplicate variant and stays noindex.
  const isPlainListing = !eventType && !city && !categoryId && !dateFrom && !dateTo && !q && !free && !rated && !genreId && !languageId && !formatId && !attendance && when === "upcoming" && sort === "soonest" && page === 1;
  const landingTitle = city && eventType
    ? `${eventTypeLabel(eventType)} events in ${city} | ExhibitTix`
    : city
      ? `Events in ${city} | ExhibitTix`
      : eventType
        ? `${eventTypeLabel(eventType)} events in India | ExhibitTix`
        : categoryId
          ? `Events by category | ExhibitTix`
          : "Discover Events | ExhibitTix";
  const landingDescription = city && eventType
    ? `Discover upcoming ${eventTypeLabel(eventType).toLowerCase()} events in ${city} on ExhibitTix.`
    : city
      ? `Discover upcoming events in ${city} on ExhibitTix.`
      : eventType
        ? `Discover upcoming ${eventTypeLabel(eventType).toLowerCase()} events across India on ExhibitTix.`
        : categoryId
          ? "Discover events by category on ExhibitTix."
          : "Discover conferences, workshops, festivals, concerts, exhibitions and community events across India.";
  const canonicalPath = isSeoLanding
    ? `/events?${new URLSearchParams(eventType ? { eventType, ...(city ? { city } : {}) } : city ? { city } : { categoryId }).toString()}`
    : "/events";

  const setMany = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
      // Remove legacy aliases once the visitor changes a filter so the URL converges on the Universal Event query contract.
      if (key === "q") next.delete("search");
      if (key === "categoryId") next.delete("category");
    }
    next.delete("minPrice");
    next.delete("maxPrice");
    next.delete("page");
    setParams(next);
  };
  const update = (key: string, value: string) => setMany({ [key]: value });
  const goToPage = (n: number) => {
    const next = new URLSearchParams(params);
    next.set("page", String(n));
    setParams(next);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const categoryName = categories.find((c) => c.id === categoryId)?.name;
  const genreName = genres.find((g) => g.id === genreId)?.name;
  const languageName = languages.find((l) => l.id === languageId)?.name;
  const formatName = formats.find((f) => f.id === formatId)?.name;
  const chips = [
    q && { key: "q", label: `"${q}"`, clear: () => { setSearch(""); update("q", ""); } },
    eventType && { key: "eventType", label: eventTypeLabel(eventType), clear: () => update("eventType", "") },
    categoryId && { key: "categoryId", label: categoryName ?? "Category", clear: () => setMany({ categoryId: "", genreId: "" }) },
    genreId && { key: "genreId", label: genreName ?? "Genre", clear: () => update("genreId", "") },
    attendance && { key: "attendance", label: ATTENDANCE_FILTERS.find((option) => option.value === attendance)?.label ?? "Where", clear: () => update("attendance", "") },
    formatId && { key: "formatId", label: formatName ?? "Format", clear: () => update("formatId", "") },
    languageId && { key: "languageId", label: languageName ?? "Language", clear: () => update("languageId", "") },
    city && { key: "city", label: city, clear: () => update("city", "") },
    free && { key: "price", label: "Free", clear: () => update("price", "") },
    rated && { key: "rated", label: "Rated 4+", clear: () => update("rated", "") },
    (dateFrom || dateTo) && { key: "dates", label: dateFrom && dateTo ? `${dateFrom} to ${dateTo}` : dateFrom ? `From ${dateFrom}` : `Until ${dateTo}`, clear: () => setMany({ dateFrom: "", dateTo: "" }) },
  ].filter((chip): chip is { key: string; label: string; clear: () => void } => Boolean(chip));
  const clearAll = () => { setSearch(""); setParams({}); };
  const filterCount = [eventType, categoryId, genreId, attendance, formatId, languageId, city, dateFrom || dateTo, sort !== "soonest" ? sort : ""].filter(Boolean).length;

  return <div className="min-h-screen bg-background">
    <SeoHead
      title={landingTitle}
      description={landingDescription.slice(0, 160)}
      canonicalUrl={canonicalPath}
      robots={isSeoLanding || isPlainListing ? "index,follow" : "noindex,follow"}
      ogTitle={landingTitle}
      ogDescription={landingDescription.slice(0, 160)}
    />
    <StructuredData
      id="event-discovery-breadcrumb"
      data={{
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: "https://exhibittix.com/" },
          { "@type": "ListItem", position: 2, name: "Events", item: "https://exhibittix.com/events" },
        ],
      }}
    />
    <Header />
    <main className="container mx-auto px-4 py-8 md:py-10">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-semibold md:text-4xl">Find events worth attending</h1>
          <p className="mt-1 text-sm text-muted-foreground" aria-live="polite">
            {query.isLoading ? "Looking for events..." : eventCountLabel(total, eventType || null)}
            {city ? ` in ${city}` : ""}
          </p>
        </div>
        <div role="group" aria-label="Show events" className="inline-flex rounded-lg border border-border bg-card p-1">
          {([["upcoming", "Upcoming"], ["past", "Past events"]] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={when === value}
              onClick={() => update("when", value === "upcoming" ? "" : value)}
              className={`min-h-9 rounded-md px-4 text-sm font-medium transition-colors duration-fast ease-standard ${when === value ? "bg-primary text-on-brand" : "text-muted-foreground hover:text-foreground"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      {/* One search box and one row of filters; everything is in the address bar, so a filtered page can be shared. */}
      <form
        role="search"
        className="mb-3 flex flex-col gap-3 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          update("q", search.trim());
        }}
      >
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input aria-label="Search events" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search events, venues or cities" className="h-12 pl-10 text-base" maxLength={200} />
        </div>
        <Button type="submit" size="lg" className="h-12 px-6">
          Search
        </Button>
      </form>
      <AssistantLink question={search.trim()} />

      <Button
        type="button"
        variant="outline"
        className="mb-3 w-full sm:hidden"
        aria-expanded={filtersOpen}
        aria-controls="event-filters"
        onClick={() => setFiltersOpen((open) => !open)}
      >
        <SlidersHorizontal className="mr-2 h-4 w-4" aria-hidden="true" />
        {filtersOpen ? "Hide filters" : filterCount > 0 ? `Filters (${filterCount})` : "Filters"}
      </Button>

      <div id="event-filters" className={`mb-4 ${filtersOpen ? "grid" : "hidden"} grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center`} role="group" aria-label="Filters">
        <Select value={eventType || "ALL"} onValueChange={(value) => update("eventType", value === "ALL" ? "" : value)}>
          <SelectTrigger aria-label="Event type" className="min-h-10 sm:w-44"><SelectValue placeholder="All event types" /></SelectTrigger>
          <SelectContent>{EVENT_TYPES.map((type) => <SelectItem key={type} value={type}>{type === "ALL" ? "All event types" : eventTypeLabel(type)}</SelectItem>)}</SelectContent>
        </Select>
        <SearchableSelect
          aria-label="Filter by category"
          className="min-h-10 sm:w-48"
          value={categoryId}
          onValueChange={(value) => setMany({ categoryId: value, genreId: value === categoryId ? genreId : "" })}
          options={categoryOptions}
          allLabel="All categories"
          placeholder="All categories"
          searchPlaceholder="Search categories"
          emptyText="No category matches."
          loading={categoriesQuery.isLoading}
        />
        {genres.length > 0 && (
          <Select value={genreId || "ALL"} onValueChange={(value) => update("genreId", value === "ALL" ? "" : value)}>
            <SelectTrigger aria-label="Genre" className="min-h-10 sm:w-44"><SelectValue placeholder="All genres" /></SelectTrigger>
            <SelectContent><SelectItem value="ALL">All genres</SelectItem>{genres.map((genre) => <SelectItem key={genre.id} value={genre.id}>{genre.name}</SelectItem>)}</SelectContent>
          </Select>
        )}
        <Select value={attendance || "ALL"} onValueChange={(value) => update("attendance", value === "ALL" ? "" : value)}>
          <SelectTrigger aria-label="Where" className="min-h-10 sm:w-44"><SelectValue placeholder="In person or online" /></SelectTrigger>
          <SelectContent><SelectItem value="ALL">In person or online</SelectItem>{ATTENDANCE_FILTERS.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
        </Select>
        {formats.length > 0 && (
          <Select value={formatId || "ALL"} onValueChange={(value) => update("formatId", value === "ALL" ? "" : value)}>
            <SelectTrigger aria-label="Format" className="min-h-10 sm:w-44"><SelectValue placeholder="All formats" /></SelectTrigger>
            <SelectContent><SelectItem value="ALL">All formats</SelectItem>{formats.map((format) => <SelectItem key={format.id} value={format.id}>{format.name}</SelectItem>)}</SelectContent>
          </Select>
        )}
        {languages.length > 0 && (
          <Select value={languageId || "ALL"} onValueChange={(value) => update("languageId", value === "ALL" ? "" : value)}>
            <SelectTrigger aria-label="Language" className="min-h-10 sm:w-44"><SelectValue placeholder="All languages" /></SelectTrigger>
            <SelectContent><SelectItem value="ALL">All languages</SelectItem>{languages.map((language) => <SelectItem key={language.id} value={language.id}>{language.name}</SelectItem>)}</SelectContent>
          </Select>
        )}
        <SearchableSelect
          aria-label="Filter by city"
          className="min-h-10 sm:w-48"
          value={city}
          onValueChange={(value) => update("city", value)}
          options={cityOptions}
          allLabel="All cities"
          placeholder="All cities"
          searchPlaceholder="Search cities"
          emptyText="No city matches."
          loading={citiesQuery.isLoading}
        />
        <DateFilter dateFrom={dateFrom} dateTo={dateTo} onChange={(range) => setMany(range)} />
        <Select value={sort} onValueChange={(value) => update("sort", value === "soonest" ? "" : value)}>
          <SelectTrigger aria-label="Sort by" className="min-h-10 sm:ml-auto sm:w-44"><SelectValue /></SelectTrigger>
          <SelectContent>{SORT_OPTIONS.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
        </Select>
      </div>

      <QuickFilters dateFrom={dateFrom} dateTo={dateTo} free={free} rated={rated} onDates={(range) => setMany(range)} onFree={(on) => update("price", on ? "free" : "")} onRated={(on) => update("rated", on ? "4" : "")} />

      {chips.length > 0 && (
        <ul className="mb-5 flex flex-wrap items-center gap-2" aria-label="Active filters">
          {chips.map((chip) => (
            <li key={chip.key}>
              <button
                type="button"
                onClick={chip.clear}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-muted px-3 text-sm text-foreground transition-colors duration-fast ease-standard hover:bg-muted/70"
                aria-label={`Remove filter ${chip.label}`}
              >
                {chip.label}
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
          <li>
            <Button type="button" variant="ghost" size="sm" onClick={clearAll}>
              Clear filters
            </Button>
          </li>
        </ul>
      )}

      {query.isLoading ? (
        <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" aria-busy="true" aria-label="Loading events">
          {Array.from({ length: 8 }).map((_, i) => (
            <li key={i} className="overflow-hidden rounded-2xl border">
              <Skeleton className="aspect-[16/10] rounded-none" />
              <div className="space-y-3 p-4">
                <Skeleton className="h-5 w-3/4" />
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-4 w-full" />
              </div>
            </li>
          ))}
        </ul>
      ) : query.isError ? (
        <ErrorState title="Couldn't load events" description="Please try again." onRetry={() => query.refetch()} />
      ) : query.data?.events.length === 0 ? (
        q ? (
          // A search that finds nothing is usually a spelling or a word too many, not a filter.
          <EmptyState
            icon={Calendar}
            title={`No ${when === "past" ? "past " : ""}events match "${q}"`}
            description={`Check the spelling, or try fewer or different words.${chips.length > 1 ? " Other filters are applied too." : ""}`}
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button variant="outline" onClick={() => { setSearch(""); update("q", ""); }}>Clear search</Button>
                {chips.length > 1 && <Button variant="ghost" onClick={clearAll}>Clear all filters</Button>}
              </div>
            }
          />
        ) : (
          <EmptyState
            icon={Calendar}
            title={when === "past" ? "No past events found" : "No events found"}
            description={chips.length > 0 ? "Nothing matches these filters. Try removing one." : when === "past" ? "Finished events appear here after they end." : "No events are on right now. Check back soon."}
            action={chips.length > 0 ? <Button variant="outline" onClick={clearAll}>Clear filters</Button> : undefined}
          />
        )
      ) : (
        <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {query.data?.events.map((event) => <EventListCard key={event.id} event={event} ended={when === "past"} />)}
        </ul>
      )}

      {totalPages > 1 && (
        <nav aria-label="Pagination" className="mt-10 flex items-center justify-center gap-3">
          <Button variant="outline" disabled={page <= 1} onClick={() => goToPage(page - 1)}>Previous</Button>
          <span className="text-sm text-muted-foreground">Page {page} of {totalPages}</span>
          <Button variant="outline" disabled={page >= totalPages} onClick={() => goToPage(page + 1)}>Next</Button>
        </nav>
      )}
      {chips.length === 0 && when === "upcoming" && landingLinks && (landingLinks.cities.length > 0 || landingLinks.categories.length > 0) && (
        <nav aria-label="Browse events by city and category" className="mt-14 grid gap-8 border-t pt-8 sm:grid-cols-2">
          {([["Events by city", landingLinks.cities, (slug: string) => landingPath(slug, null)], ["Events by category", landingLinks.categories, (slug: string) => landingPath(null, slug)]] as const).map(([title, items, hrefFor]) => items.length > 0 && (
            <section key={title}>
              <h2 className="font-display text-lg font-semibold">{title}</h2>
              <ul className="mt-3 flex flex-wrap gap-2">
                {items.map((item) => <li key={item.slug}><Link to={hrefFor(item.slug)} className="inline-flex min-h-10 items-center rounded-full border px-4 text-sm hover:bg-muted">{item.name}</Link></li>)}
              </ul>
            </section>
          ))}
        </nav>
      )}
    </main>
    <Footer />
  </div>;
}
