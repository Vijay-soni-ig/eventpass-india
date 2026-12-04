import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Calendar, MapPin, Search, ArrowRight, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { EventCoverFallback } from "@/components/ui/event-cover-fallback";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { usePublicEventCategories, usePublicEvents } from "@/hooks/usePublicEvents";
import { getPublicEventPath } from "@/lib/publicUrls";
import SeoHead from "@/components/SeoHead";
import StructuredData from "@/components/StructuredData";
import { EVENT_TYPE_LABELS, eventCountLabel, eventTypeLabel, ticketPriceLabel } from "@/lib/eventLabels";

// EXHIBITION is the platform's core event type and must stay filterable here (/exhibitions renders this page too).
const EVENT_TYPES = ["ALL", ...Object.keys(EVENT_TYPE_LABELS)];

function dateLabel(value: string | null) {
  if (!value) return "Date TBA";
  return new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export default function EventDiscovery() {
  const [params, setParams] = useSearchParams();
  // 001E compatibility: legacy /exhibitions URLs used `search` and `category`.
  // Accept those aliases so existing homepage links and bookmarks keep working
  // while the Universal Event API remains the canonical read model.
  const q = params.get("q") ?? params.get("search") ?? "";
  const eventType = params.get("eventType") ?? "";
  const city = params.get("city") ?? "";
  const categoryId = params.get("categoryId") ?? params.get("category") ?? "";
  const dateFrom = params.get("dateFrom") ?? "";
  const dateTo = params.get("dateTo") ?? "";
  const sort = (params.get("sort") as "soonest" | "newest" | "title" | null) ?? "soonest";
  // Finished events stay reachable: "Past events" lists them, most recent first.
  const when: "upcoming" | "past" = params.get("when") === "past" ? "past" : "upcoming";
  const page = Math.max(1, Number(params.get("page")) || 1);
  const [search, setSearch] = useState(q);
  const [cityDraft, setCityDraft] = useState(city);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const activeFilterCount = [q, eventType, city, categoryId, dateFrom, dateTo, sort !== "soonest" ? sort : "", when === "past" ? when : ""].filter(Boolean).length;

  const categoriesQuery = usePublicEventCategories();
  const categories = categoriesQuery.data?.categories ?? [];
  // Keep the city box in step with the URL when filters are cleared or changed elsewhere.
  useEffect(() => setCityDraft(city), [city]);
  const query = usePublicEvents({ q: q || undefined, eventType: eventType || undefined, categoryId: categoryId || undefined, city: city || undefined, dateFrom: dateFrom || undefined, dateTo: dateTo || undefined, sort, when, page, limit: 20 });

  const totalPages = Math.max(1, Math.ceil((query.data?.total ?? 0) / 20));
  const isSeoLanding = Boolean((eventType || city || categoryId) && !dateFrom && !dateTo && !q && when === "upcoming");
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

  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    // Remove legacy aliases once the visitor changes a filter so the URL
    // converges on the Universal Event query contract.
    if (key === "q") next.delete("search");
    if (key === "categoryId") next.delete("category");
    next.delete("minPrice");
    next.delete("maxPrice");
    next.delete("page");
    setParams(next);
  };

  return <div className="min-h-screen bg-background">
    <SeoHead
      title={landingTitle}
      description={landingDescription.slice(0, 160)}
      canonicalUrl={canonicalPath}
      robots={isSeoLanding ? "index,follow" : "noindex,follow"}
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
    <section className="gradient-hero py-8 md:py-12">
      <div className="container mx-auto px-4">
        <p className="text-on-brand text-sm font-medium mb-2">Discover on ExhibitTix</p>
        <h1 className="font-display text-3xl md:text-4xl font-semibold text-on-brand mb-3">Find events worth attending</h1>
        <p className="hidden text-on-brand max-w-2xl sm:block">Discover conferences, workshops, festivals, concerts, exhibitions and community events.</p>
        <form className="mt-5 flex sm:mt-7 flex-col sm:flex-row gap-3 max-w-3xl" onSubmit={(e) => { e.preventDefault(); update("q", search.trim()); }}>
          <Input aria-label="Search events" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search events, venues or cities..." className="h-12 bg-background" maxLength={200} />
          <Button type="submit" size="lg" className="h-12 gap-2"><Search className="w-4 h-4" />Search</Button>
        </form>
      </div>
    </section>

    <main className="container mx-auto px-4 py-8">
      {categories.length > 0 && (
        <nav aria-label="Browse by category" className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
          {[{ id: "", name: "All" }, ...categories.slice(0, 10)].map((category) => {
            const selected = (categoryId || "") === category.id;
            return (
              <button
                key={category.id || "all"}
                type="button"
                aria-pressed={selected}
                onClick={() => update("categoryId", category.id)}
                className={`min-h-10 shrink-0 rounded-full border px-4 text-sm font-medium transition-colors duration-fast ease-standard ${selected ? "border-primary bg-primary text-on-brand" : "border-border bg-card text-foreground hover:border-primary hover:text-primary"}`}
              >
                {category.name}
              </button>
            );
          })}
        </nav>
      )}

      <div role="group" aria-label="Show events" className="mb-4 inline-flex rounded-lg border border-border bg-card p-1">
        {([["upcoming", "Upcoming"], ["past", "Past events"]] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={when === value}
            onClick={() => update("when", value === "upcoming" ? "" : value)}
            className={`min-h-10 rounded-md px-4 text-sm font-medium transition-colors duration-fast ease-standard ${when === value ? "bg-primary text-on-brand" : "text-muted-foreground hover:text-foreground"}`}
          >
            {label}
          </button>
        ))}
      </div>

      <Card className="mb-6 border-border/70 shadow-sm">
        <CardContent className="p-4 md:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="font-semibold text-base">Find your event</h2>
              <p className="text-xs text-muted-foreground mt-0.5">Use the filters below to narrow your results.</p>
            </div>
            {(q || eventType || city || categoryId || dateFrom || dateTo || sort !== "soonest" || when === "past") && (
              <Button type="button" variant="ghost" size="sm" onClick={() => { setSearch(""); setCityDraft(""); setParams({}); }}>
                Clear filters
              </Button>
            )}
          </div>
          <Button type="button" variant="outline" size="sm" className="mb-3 w-full justify-between sm:hidden" aria-expanded={filtersOpen} aria-controls="event-filter-grid" onClick={() => setFiltersOpen((open) => !open)}>
            <span className="inline-flex items-center gap-2"><SlidersHorizontal className="h-4 w-4" aria-hidden="true" />{filtersOpen ? "Hide filters" : "Show filters"}</span>
            {activeFilterCount > 0 && <span className="rounded-full bg-primary px-2 py-0.5 text-xs text-on-brand">{activeFilterCount}</span>}
          </Button>
          <div id="event-filter-grid" className={`${filtersOpen ? "grid" : "hidden"} sm:grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3`}>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground" htmlFor="event-type-filter">Event type</label>
              <Select value={eventType || "ALL"} onValueChange={(value) => update("eventType", value === "ALL" ? "" : value)}>
                <SelectTrigger id="event-type-filter" className="w-full"><SelectValue placeholder="All event types" /></SelectTrigger>
                <SelectContent>{EVENT_TYPES.map((type) => <SelectItem key={type} value={type}>{type === "ALL" ? "All event types" : eventTypeLabel(type)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground" htmlFor="event-category-filter">Category</label>
              <Select value={categoryId || "all"} onValueChange={(value) => update("categoryId", value === "all" ? "" : value)}>
                <SelectTrigger id="event-category-filter" aria-label="Filter by category" className="w-full"><SelectValue placeholder="All categories" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All categories</SelectItem>
                  {categories.map((category) => <SelectItem key={category.id} value={category.id}>{category.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground" htmlFor="event-city-filter">City</label>
              <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); update("city", cityDraft.trim()); }}>
                <Input id="event-city-filter" aria-label="Filter by city" value={cityDraft} onChange={(e) => setCityDraft(e.target.value)} placeholder="Any city" className="min-w-0" maxLength={100} />
                <Button type="submit" variant="outline" size="icon" aria-label="Apply"><MapPin className="w-4 h-4" /></Button>
              </form>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground" htmlFor="event-date-from">From date</label>
              <Input id="event-date-from" aria-label="Events from date" type="date" value={dateFrom} onChange={(e) => update("dateFrom", e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground" htmlFor="event-date-to">To date</label>
              <Input id="event-date-to" aria-label="Events to date" type="date" min={dateFrom || undefined} value={dateTo} onChange={(e) => update("dateTo", e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground" htmlFor="event-sort-filter">Sort by</label>
              <Select value={sort} onValueChange={(value) => update("sort", value)}>
                <SelectTrigger id="event-sort-filter" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="soonest">Soonest</SelectItem><SelectItem value="newest">Newest</SelectItem><SelectItem value="title">Event name</SelectItem></SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      {(q || city || dateFrom || dateTo || eventType) && (
        <ul className="mb-3 flex flex-wrap gap-2" aria-label="Active filters">
          {[
            q && { key: "q", label: `"${q}"` },
            city && { key: "city", label: city },
            eventType && { key: "eventType", label: eventTypeLabel(eventType) },
            dateFrom && { key: "dateFrom", label: `From ${dateFrom}` },
            dateTo && { key: "dateTo", label: `To ${dateTo}` },
          ].filter(Boolean).map((chip) => {
            const c = chip as { key: string; label: string };
            return (
              <li key={c.key}>
                <button
                  type="button"
                  onClick={() => { if (c.key === "q") setSearch(""); if (c.key === "city") setCityDraft(""); update(c.key, ""); }}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-muted px-3 text-sm text-foreground transition-colors duration-fast ease-standard hover:bg-muted/70"
                  aria-label={`Remove filter ${c.label}`}
                >
                  {c.label}<span aria-hidden="true">×</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex items-center justify-between mb-4">
        <p className="text-sm text-muted-foreground" aria-live="polite">{eventCountLabel(query.data?.total ?? 0, eventType || null)}</p>
      </div>

      {query.isLoading ? <div className="grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">{Array.from({length:8}).map((_,i)=><div key={i} className="rounded-xl border overflow-hidden"><Skeleton className="aspect-video"/><div className="p-4 space-y-3"><Skeleton className="h-5 w-3/4"/><Skeleton className="h-4 w-1/2"/><Skeleton className="h-4 w-full"/></div></div>)}</div>
      : query.isError ? <ErrorState title="Couldn't load events" description="Please try again." onRetry={() => query.refetch()} />
      : query.data?.events.length === 0 ? <EmptyState icon={Calendar} title={when === "past" ? "No past events found" : "No events found"} description={when === "past" ? "Finished events appear here after they end." : "Try a different search, city or event type."} action={<Button variant="outline" onClick={() => { setSearch(""); setParams({}); }}>Clear filters</Button>} />
      : <div className="grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
        {query.data?.events.map(event => <Card key={event.id} className="overflow-hidden group transition-[box-shadow,transform] duration-base ease-standard hover:-translate-y-0.5 hover:shadow-lg motion-reduce:transform-none">
          <Link to={getPublicEventPath(event.id)} className="flex sm:block">
            <div className="w-28 shrink-0 aspect-square sm:w-auto sm:aspect-video bg-muted overflow-hidden">{event.coverImageUrl ? <img src={event.coverImageUrl} alt={event.title} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-slow ease-standard motion-reduce:transform-none" loading="lazy" decoding="async"/> : <EventCoverFallback type={event.eventType}/>}</div>
            <CardContent className="p-3 sm:p-4 min-w-0 flex-1">
              <p className="text-xs font-medium text-primary mb-1">{event.category?.name ?? eventTypeLabel(event.eventType)}</p>
              <h2 className="font-semibold line-clamp-2 sm:min-h-12 group-hover:text-primary">{event.title}</h2>
              <div className="mt-3 space-y-1.5 text-sm text-muted-foreground">
                <div className="flex gap-2"><Calendar className="w-4 h-4 shrink-0 text-primary"/><span>{dateLabel(event.startDate)}</span></div>
                <div className="flex gap-2"><MapPin className="w-4 h-4 shrink-0 text-primary"/><span className="truncate">{event.venue ?? "Venue TBA"}{event.city ? `, ${event.city}` : ""}</span></div>
              </div>
              {when === "past" ? <p className="mt-3 text-sm font-semibold text-muted-foreground" data-testid="event-card-ended">Event ended</p> : (() => {
                const price = ticketPriceLabel(event.ticketSummary);
                return price && <p className={`mt-3 text-sm font-semibold ${price.soldOut ? "text-destructive-ink" : "text-foreground"}`} data-testid="event-card-price">{price.text}</p>;
              })()}
              <div className="mt-2 sm:mt-4 flex items-center justify-between gap-3"><span className="text-xs text-muted-foreground truncate">{event.organizer.name}</span><span className="hidden sm:inline text-sm font-medium text-primary shrink-0">{when === "past" ? "View details" : "View event"} <ArrowRight className="inline w-3 h-3"/></span></div>
            </CardContent>
          </Link>
        </Card>)}
      </div>}

      {totalPages > 1 && <div className="flex justify-center gap-3 mt-8"><Button variant="outline" disabled={page <= 1} onClick={() => { const n=new URLSearchParams(params); n.set("page", String(page-1)); setParams(n); }}>Previous</Button><span className="flex items-center text-sm text-muted-foreground">Page {page} of {totalPages}</span><Button variant="outline" disabled={page >= totalPages} onClick={() => { const n=new URLSearchParams(params); n.set("page", String(page+1)); setParams(n); }}>Next</Button></div>}
    </main>
    <Footer />
  </div>;
}
