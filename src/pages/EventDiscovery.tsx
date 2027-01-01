import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowDownUp, Calendar, SlidersHorizontal, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AssistantLink } from "@/components/AssistantLink";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { PageBand } from "@/components/layout/PageBand";
import { CategoryTiles } from "@/components/events/CategoryTiles";
import { DateFilter } from "@/components/events/DateFilter";
import { EventFilterPanel, FilterChoice, FilterDates } from "@/components/events/EventFilterPanel";
import { EventGridSkeleton } from "@/components/events/EventGridSkeleton";
import { EventListCard } from "@/components/events/EventListCard";
import { EVENT_GRID } from "@/components/events/EventTile";
import { QuickFilters } from "@/components/events/QuickFilters";
import { SponsoredEvent } from "@/components/events/SponsoredEvent";
import { SurpriseStrip } from "@/components/events/SurpriseStrip";
import { usePublicCities } from "@/hooks/usePublicCities";
import { usePublicLandingLinks } from "@/hooks/usePublicLanding";
import { landingPath } from "@/lib/landingPaths";
import { useEventCategoryCounts, usePublicEventCategories, usePublicEventCities, usePublicEventFormats, usePublicEventLanguages, usePublicEventPages, type PublicEventSort } from "@/hooks/usePublicEvents";
import SeoHead from "@/components/SeoHead";
import StructuredData from "@/components/StructuredData";
import { api } from "@/lib/apiClient";
import { bandPhoto } from "@/lib/bandPhoto";
import { findCatalogCity } from "@/lib/cityMatch";
import { DATE_PRESETS, activePreset, presetRange, type DatePreset } from "@/lib/eventDateFilters";
import { groupByDay, startTimeLabel } from "@/lib/eventGroups";
import { EVENT_TYPE_LABELS, eventCountLabel, eventTypeLabel } from "@/lib/eventLabels";
import { ATTENDANCE_FILTERS } from "@/lib/attendanceMode";
import { inApp } from "@/lib/nativeApp";
import { getPublicEventPath } from "@/lib/publicUrls";
import { cn } from "@/lib/utils";
import type { UniversalEventListItem, UniversalEventListResponse } from "@/types/event";

// EXHIBITION is the platform's core event type and must stay filterable here (/exhibitions renders this page too).
const EVENT_TYPES = Object.keys(EVENT_TYPE_LABELS);
/** Four rows of five. */
const PAGE_SIZE = 20;
const MAX_TILES = 8;

const SORT_OPTIONS: Array<{ value: PublicEventSort; label: string }> = [
  { value: "soonest", label: "Soonest first" },
  { value: "newest", label: "Newest first" },
  { value: "title", label: "Event name" },
  { value: "price-low", label: "Price: low to high" },
  { value: "price-high", label: "Price: high to low" },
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
  const navigate = useNavigate();
  const [filtersOpen, setFiltersOpen] = useState(false);

  const landingLinks = usePublicLandingLinks().data;
  const categoriesQuery = usePublicEventCategories();
  const languages = usePublicEventLanguages().data ?? [];
  const formats = usePublicEventFormats().data ?? [];
  const categories = useMemo(() => categoriesQuery.data?.categories ?? [], [categoriesQuery.data]);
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

  const listParams = { q: q || undefined, eventType: eventType || undefined, categoryId: categoryId || undefined, genreId: genreId || undefined, languageId: languageId || undefined, formatId: formatId || undefined, attendance: attendance || undefined, city: city || undefined, dateFrom: dateFrom || undefined, dateTo: dateTo || undefined, price: free ? "free" as const : undefined, rated: rated ? "4" as const : undefined, sort, when };
  const query = usePublicEventPages({ ...listParams, limit: PAGE_SIZE }, page);
  const total = query.data?.pages[0]?.total ?? 0;
  const events = useMemo(() => {
    // The paid events at the top take turns, so one can come back on a later page.
    const seen = new Set<string>();
    return (query.data?.pages ?? []).flatMap((p) => p.events).filter((e) => !seen.has(e.id) && seen.add(e.id));
  }, [query.data]);
  // Paid events lead only the list in date order; any other order is the visitor's own.
  const sponsored = useMemo(() => (sort === "soonest" && when === "upcoming" ? events.filter((e) => e.featured) : []), [events, sort, when]);
  const groups = useMemo(() => (sort === "soonest" && when === "upcoming" ? groupByDay(events.filter((e) => !e.featured)) : null), [events, sort, when]);
  const counts = useEventCategoryCounts(city).data;
  const catalogCity = findCatalogCity(usePublicCities().data ?? [], city);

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
  const categoryName = categories.find((c) => c.id === categoryId)?.name;
  const genreName = genres.find((g) => g.id === genreId)?.name;
  const languageName = languages.find((l) => l.id === languageId)?.name;
  const formatName = formats.find((f) => f.id === formatId)?.name;
  const chips = [
    q && { key: "q", label: `"${q}"`, clear: () => { update("q", ""); } },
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
  const clearAll = () => { setParams({}); };
  // What a tile or a chip on the page already shows as chosen needs no second chip.
  const shownElsewhere = new Set(["price", "rated", "dates", "categoryId"]);
  const panelChips = chips.filter((chip) => !shownElsewhere.has(chip.key));
  const panelCount = [eventType, genreId, attendance, formatId, languageId].filter(Boolean).length;

  const cityName = catalogCity?.name ?? city;
  const kind = categoryName ?? (eventType ? eventTypeLabel(eventType) : "");
  const heading = q
    ? `Results for "${q}"`
    : when === "past"
      ? `Past ${kind ? `${kind} ` : ""}events${city ? ` in ${cityName}` : ""}`
      : kind
        ? `${kind} events${city ? ` in ${cityName}` : ""}`
        : `What's on in ${cityName || "India"}`;

  const tileHref = (id: string) => {
    const next = new URLSearchParams(params);
    for (const key of ["category", "genreId", "page"]) next.delete(key);
    if (id === categoryId) next.delete("categoryId");
    else next.set("categoryId", id);
    return `?${next}`;
  };
  const tiles = (() => {
    const list = (counts ?? []).slice(0, MAX_TILES);
    // The chosen category always has its tile, also when it has nothing coming up or is not among the biggest.
    if (categoryId && categoryName && !list.some((c) => c.id === categoryId)) {
      list.splice(MAX_TILES - 1);
      list.push(counts?.find((c) => c.id === categoryId) ?? { id: categoryId, name: categoryName, count: 0 });
    }
    return list.map((c) => ({ key: c.id, name: c.name, count: when === "upcoming" ? c.count : undefined, to: tileHref(c.id), selected: c.id === categoryId }));
  })();

  const surprise = async () => {
    const query = new URLSearchParams(Object.entries({ ...listParams, limit: "1", page: String(1 + Math.floor(Math.random() * total)) }).filter((entry): entry is [string, string] => Boolean(entry[1])));
    const picked = await api.get<UniversalEventListResponse>(`/api/public/events?${query}`).then((r) => r.events[0]).catch(() => undefined);
    navigate(getPublicEventPath((picked ?? events[Math.floor(Math.random() * events.length)]).id));
  };
  const card = (event: UniversalEventListItem, badge?: string | null) => <EventListCard key={event.id} event={event} ended={when === "past"} badge={badge} />;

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
    <main className="container mx-auto px-4 pb-10 pt-4 sm:pt-6">
      <PageBand
        title={heading}
        photo={bandPhoto(catalogCity, categoryName)}
        description={<p aria-live="polite">{query.isLoading ? "Looking for events..." : query.isError ? "" : `${eventCountLabel(total, null)}${when === "past" ? "" : " coming up"}`}</p>}
      >
        <div role="group" aria-label="Show events" className="inline-flex rounded-full border border-on-brand/40 bg-on-brand/10 p-1">
          {([["upcoming", "Coming up"], ["past", "Past events"]] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={when === value}
              onClick={() => update("when", value === "upcoming" ? "" : value)}
              className={cn("relative min-h-9 rounded-full px-4 text-sm font-medium transition-colors duration-fast ease-standard before:absolute before:-inset-y-1.5 before:inset-x-0 before:content-[''] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-brand", when === value ? "bg-card text-foreground" : "text-on-brand hover:bg-on-brand/10")}
            >
              {label}
            </button>
          ))}
        </div>
      </PageBand>

      <CategoryTiles tiles={tiles} className="mt-4 sm:mt-5" />

      {/* The search box is the one in the header; everything chosen here is in the address bar, so a filtered page can be shared. */}
      <div className="mt-4 flex items-center justify-between gap-4 sm:mt-5">
        <QuickFilters dateFrom={dateFrom} dateTo={dateTo} free={free} rated={rated} onDates={(range) => setMany(range)} onFree={(on) => update("price", on ? "free" : "")} onRated={(on) => update("rated", on ? "4" : "")}>
          <DateFilter dateFrom={dateFrom} dateTo={dateTo} onChange={(range) => setMany(range)} />
        </QuickFilters>
        <div className="hidden shrink-0 items-center gap-2 md:flex">
          <Button type="button" variant="outline" className="h-11 gap-2 md:h-11" aria-haspopup="dialog" onClick={() => setFiltersOpen(true)}>
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            More filters{panelCount > 0 ? ` (${panelCount})` : ""}
          </Button>
          <Select value={sort} onValueChange={(value) => update("sort", value === "soonest" ? "" : value)}>
            <SelectTrigger aria-label="Sort by" className="h-11 w-auto gap-2 font-medium"><ArrowDownUp className="h-4 w-4 shrink-0" aria-hidden="true" /><SelectValue /></SelectTrigger>
            <SelectContent>{SORT_OPTIONS.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </div>
      <AssistantLink question={q} />

      {chips.length > 0 && (
        <ul className="mt-3 flex flex-wrap items-center gap-2" aria-label="Active filters">
          {panelChips.map((chip) => (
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

      <EventFilterPanel open={filtersOpen} onOpenChange={setFiltersOpen} doneLabel={query.isLoading ? "Show events" : total === 0 ? "No events match" : `Show ${eventCountLabel(total, null)}`} onClear={chips.length > 0 || sort !== "soonest" ? clearAll : undefined}>
        <div className="md:hidden">
          <FilterChoice title="Sort by" value={sort} options={SORT_OPTIONS} onChange={(value) => update("sort", value === "soonest" ? "" : value)} />
        </div>
        <FilterChoice
          title="When"
          value={dateFrom || dateTo ? activePreset(dateFrom, dateTo) ?? "other" : ""}
          options={[{ value: "", label: "Any day" }, ...DATE_PRESETS.map((p) => ({ value: p.key, label: p.label }))]}
          onChange={(value) => setMany(value ? presetRange(value as DatePreset) : { dateFrom: "", dateTo: "" })}
        >
          <FilterDates dateFrom={dateFrom} dateTo={dateTo} onChange={(range) => setMany(range)} />
        </FilterChoice>
        <FilterChoice title="Where" value={attendance} options={[{ value: "", label: "Anywhere" }, ...ATTENDANCE_FILTERS]} onChange={(value) => update("attendance", value)}>
          <SearchableSelect
            aria-label="Filter by city"
            className="min-h-11 w-full"
            value={city}
            onValueChange={(value) => update("city", value)}
            options={cityOptions}
            allLabel="All cities"
            placeholder="All cities"
            searchPlaceholder="Search cities"
            emptyText="No city matches."
            loading={citiesQuery.isLoading}
          />
        </FilterChoice>
        {(counts?.length ?? 0) > MAX_TILES && (
          <FilterChoice title="Category" value="" options={[]} onChange={() => undefined}>
            <SearchableSelect
              aria-label="Filter by category"
              className="min-h-11 w-full"
              value={categoryId}
              onValueChange={(value) => setMany({ categoryId: value, genreId: value === categoryId ? genreId : "" })}
              options={categoryOptions}
              allLabel="All categories"
              placeholder="All categories"
              searchPlaceholder="Search categories"
              emptyText="No category matches."
              loading={categoriesQuery.isLoading}
            />
          </FilterChoice>
        )}
        {genres.length > 0 && <FilterChoice title="Genre" value={genreId} options={[{ value: "", label: "All" }, ...genres.map((g) => ({ value: g.id, label: g.name }))]} onChange={(value) => update("genreId", value)} />}
        <FilterChoice title="Kind of event" value={eventType} options={[{ value: "", label: "All" }, ...EVENT_TYPES.map((type) => ({ value: type, label: eventTypeLabel(type) }))]} onChange={(value) => update("eventType", value)} />
        {formats.length > 0 && <FilterChoice title="Format" value={formatId} options={[{ value: "", label: "All" }, ...formats.map((f) => ({ value: f.id, label: f.name }))]} onChange={(value) => update("formatId", value)} />}
        {languages.length > 0 && <FilterChoice title="Language" value={languageId} options={[{ value: "", label: "All" }, ...languages.map((l) => ({ value: l.id, label: l.name }))]} onChange={(value) => update("languageId", value)} />}
      </EventFilterPanel>

      <div className="mt-6">
      {query.isLoading ? (
        <EventGridSkeleton />
      ) : query.isError && events.length === 0 ? (
        <ErrorState title="Couldn't load events" description="Please try again." onRetry={() => query.refetch()} />
      ) : events.length === 0 ? (
        q ? (
          // A search that finds nothing is usually a spelling or a word too many, not a filter.
          <EmptyState
            icon={Calendar}
            title={`No ${when === "past" ? "past " : ""}events match "${q}"`}
            description={`Check the spelling, or try fewer or different words.${chips.length > 1 ? " Other filters are applied too." : ""}`}
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button variant="outline" onClick={() => { update("q", ""); }}>Clear search</Button>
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
        <>
          {sponsored.length > 0 && (
            <section aria-label="Sponsored events">
              <SponsoredEvent event={sponsored[0]} />
              {sponsored.length > 1 && <ul className={cn(EVENT_GRID, "mt-4")}>{sponsored.slice(1).map((event) => card(event))}</ul>}
            </section>
          )}
          {groups ? groups.map((group, i) => (
            <section key={group.key} aria-labelledby={`day-${group.key}`} className={i === 0 && sponsored.length === 0 ? undefined : "mt-8 sm:mt-9"}>
              <div className="mb-4 flex items-center gap-3.5">
                <span aria-hidden="true" className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-2xl bg-brand-navy text-on-brand">
                  {group.day ? (
                    <>
                      <span className="text-xs font-semibold uppercase leading-none">{new Date(`${group.day}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" })}</span>
                      <span className="mt-1 font-display text-xl font-semibold leading-none">{Number(group.day.slice(8))}</span>
                    </>
                  ) : <Calendar className="h-6 w-6" />}
                </span>
                <div>
                  <h2 id={`day-${group.key}`} className="font-display text-xl font-semibold leading-tight sm:text-2xl">{group.title}</h2>
                  {/* The last day may go on below "Show more", so its number would be wrong. */}
                  {!(query.hasNextPage && i === groups.length - 1) && <p className="text-sm text-muted-foreground">{eventCountLabel(group.events.length, null)}</p>}
                </div>
              </div>
              <ul className={EVENT_GRID}>{group.events.map((event) => card(event, group.day ? startTimeLabel(event.startTime) : undefined))}</ul>
            </section>
          )) : (
            <section aria-label={when === "past" ? "Past events" : "Events"}>
              <h2 className="sr-only">{when === "past" ? "Past events" : "Events"}</h2>
              <ul className={EVENT_GRID}>{events.map((event) => card(event))}</ul>
            </section>
          )}

          {(query.hasNextPage || page > 1) && (
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              {page > 1 && <Button variant="outline" className="h-12 px-6 md:h-12" onClick={() => setMany({})}>Back to the first events</Button>}
              {query.hasNextPage && <Button variant="outline" className="h-12 px-8 md:h-12" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{query.isFetchingNextPage ? "Loading..." : query.isFetchNextPageError ? "Couldn't load more. Try again" : "Show more events"}</Button>}
            </div>
          )}
          {when === "upcoming" && total > 3 && <SurpriseStrip total={total} onPick={surprise} />}
        </>
      )}
      </div>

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
      {/* Phones: the filters follow along, above the app's tabs, and stop where the page ends. */}
      <div className={cn("pointer-events-none sticky z-30 mt-6 flex justify-center md:hidden", inApp ? "bottom-20" : "bottom-5")}>
        <Button type="button" className="pointer-events-auto h-12 gap-2 rounded-full bg-brand-navy px-6 text-on-brand shadow-lg hover:bg-brand-navy" aria-haspopup="dialog" onClick={() => setFiltersOpen(true)}>
          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
          Filters{panelCount > 0 ? ` (${panelCount})` : ""}
        </Button>
      </div>
    </main>
    <Footer />
  </div>;
}
