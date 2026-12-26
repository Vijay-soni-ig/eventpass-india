import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CalendarDays, MapPin, Search, Star, Users, X } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import SeoHead from "@/components/SeoHead";
import StructuredData from "@/components/StructuredData";
import { useOrganizerDirectory, type OrganizerDirectorySort } from "@/hooks/useDiscover";
import { usePublicEventCities } from "@/hooks/usePublicEvents";
import { organizerRatingLabel } from "@/lib/socialProof";
import { cn, resolveAssetUrl } from "@/lib/utils";
import type { OrganizerSearchResult } from "@/types/discovery";

const PAGE_SIZE = 24;

const SORT_OPTIONS: Array<{ value: OrganizerDirectorySort; label: string }> = [
  { value: "followers", label: "Most followed" },
  { value: "rating", label: "Top rated" },
  { value: "events", label: "Most upcoming events" },
  { value: "newest", label: "Newest" },
];

const organizerCountLabel = (total: number) => `${total.toLocaleString("en-IN")} ${total === 1 ? "organizer" : "organizers"}`;

/** One organizer: logo, name, city, rating, followers and upcoming events. Opens their public page. */
function OrganizerCard({ organizer }: { organizer: OrganizerSearchResult }) {
  const rating = organizerRatingLabel(organizer.rating);
  const followers = organizer._count.follows;
  const upcoming = organizer._count.events;
  const body = (
    <>
      <Avatar className="h-14 w-14 shrink-0 border border-border">
        <AvatarImage src={organizer.logoUrl ? resolveAssetUrl(organizer.logoUrl) : undefined} alt="" />
        <AvatarFallback className="text-lg font-semibold">{organizer.name.trim().charAt(0).toUpperCase() || "?"}</AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1">
        <h2 className="truncate font-semibold">{organizer.name}</h2>
        {organizer.city && (
          <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
            <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
            {organizer.city}
          </p>
        )}
        {rating && (
          <p className="mt-1 flex items-center gap-1.5 text-sm text-foreground" data-testid="organizer-card-rating">
            <Star className="h-3.5 w-3.5 shrink-0 fill-warning text-warning" aria-hidden="true" />
            <span className="sr-only">{rating.spoken}</span>
            <span aria-hidden="true"><span className="font-medium">{rating.average}</span> <span className="text-muted-foreground">· {rating.detail}</span></span>
          </p>
        )}
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <CalendarDays className="h-3 w-3" aria-hidden="true" />
            {upcoming} upcoming {upcoming === 1 ? "event" : "events"}
          </span>
          {followers > 0 && (
            <span className="inline-flex items-center gap-1">
              <Users className="h-3 w-3" aria-hidden="true" />
              {followers.toLocaleString("en-IN")} {followers === 1 ? "follower" : "followers"}
            </span>
          )}
        </p>
      </div>
    </>
  );
  const shell = "flex h-full items-center gap-3 rounded-xl border border-border bg-card p-4";
  return (
    <li className="min-w-0">
      {organizer.slug ? (
        <Link
          to={`/organizers/${encodeURIComponent(organizer.slug)}`}
          className={cn(shell, "transition-[colors,transform,box-shadow] duration-fast ease-standard hover:-translate-y-0.5 hover:border-primary hover:shadow-md motion-reduce:transform-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary")}
        >
          {body}
        </Link>
      ) : (
        <div className={shell}>{body}</div>
      )}
    </li>
  );
}

/** "Find organizers": every organizer with a public page, to search, narrow by city, and sort or filter by rating. */
export default function OrganizerDirectory() {
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const city = params.get("city") ?? "";
  // An unknown sort in the address bar (an old link, a typo) falls back to Most followed instead of failing the list.
  const sort = SORT_OPTIONS.find((option) => option.value === params.get("sort"))?.value ?? "followers";
  const rated = params.get("rated") === "4";
  const page = Math.max(1, Number(params.get("page")) || 1);
  const [search, setSearch] = useState(q);

  const citiesQuery = usePublicEventCities();
  const cityOptions = useMemo(() => {
    const list = (citiesQuery.data ?? []).map((c) => ({ value: c.city, label: c.city }));
    if (city && !list.some((o) => o.value.toLowerCase() === city.toLowerCase())) list.unshift({ value: city, label: city });
    return list;
  }, [citiesQuery.data, city]);

  const query = useOrganizerDirectory({ q: q || undefined, city: city || undefined, sort, rated: rated ? "4" : undefined, page, limit: PAGE_SIZE });
  const total = query.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const setMany = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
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

  const chips = [
    q && { key: "q", label: `"${q}"`, clear: () => { setSearch(""); update("q", ""); } },
    city && { key: "city", label: city, clear: () => update("city", "") },
    rated && { key: "rated", label: "Rated 4+", clear: () => update("rated", "") },
  ].filter((chip): chip is { key: string; label: string; clear: () => void } => Boolean(chip));
  const clearAll = () => { setSearch(""); setParams({}); };
  const isPlainListing = !q && !city && !rated && sort === "followers" && page === 1;
  const description = "Find event organizers across India: see how people rated their events, follow them, and book what they run next.";

  return <div className="min-h-screen bg-background">
    <SeoHead
      title="Find event organizers"
      description={description}
      canonicalUrl="/find-organizers"
      robots={isPlainListing ? "index,follow" : "noindex,follow"}
      ogTitle="Find event organizers"
      ogDescription={description}
    />
    <StructuredData
      id="organizer-directory-breadcrumb"
      data={{
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: "https://exhibittix.com/" },
          { "@type": "ListItem", position: 2, name: "Find organizers", item: "https://exhibittix.com/find-organizers" },
        ],
      }}
    />
    <Header />
    <main className="container mx-auto px-4 py-8 md:py-10">
      <header className="mb-6">
        <h1 className="font-display text-3xl font-semibold md:text-4xl">Find event organizers</h1>
        <p className="mt-1 text-sm text-muted-foreground" aria-live="polite">
          {query.isLoading ? "Looking for organizers..." : organizerCountLabel(total)}
          {city ? ` in ${city}` : ""}
        </p>
      </header>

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
          <Input aria-label="Search organizers" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search organizers by name or city" className="h-12 pl-10 text-base" maxLength={200} />
        </div>
        <Button type="submit" size="lg" className="h-12 px-6">
          Search
        </Button>
      </form>

      <div className="mb-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center" role="group" aria-label="Filters">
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
        <Select value={sort} onValueChange={(value) => update("sort", value === "followers" ? "" : value)}>
          <SelectTrigger aria-label="Sort by" className="min-h-10 sm:ml-auto sm:w-52"><SelectValue /></SelectTrigger>
          <SelectContent>{SORT_OPTIONS.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
        </Select>
      </div>

      <div className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0" role="group" aria-label="Quick filters">
        <button
          type="button"
          aria-pressed={rated}
          onClick={() => update("rated", rated ? "" : "4")}
          className={cn(
            "min-h-10 shrink-0 rounded-full border px-4 text-sm font-medium transition-colors duration-fast ease-standard focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
            rated ? "border-primary bg-primary text-on-brand" : "border-border bg-card text-foreground hover:bg-muted",
          )}
        >
          Rated 4+
        </button>
      </div>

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
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" aria-busy="true" aria-label="Loading organizers">
          {Array.from({ length: 8 }).map((_, i) => <li key={i}><Skeleton className="h-28 rounded-xl" /></li>)}
        </ul>
      ) : query.isError ? (
        <ErrorState title="Couldn't load organizers" description="Please try again." onRetry={() => query.refetch()} />
      ) : !query.data || query.data.items.length === 0 ? (
        <EmptyState
          icon={Users}
          title={q ? `No organizers match "${q}"` : "No organizers found"}
          description={chips.length > 0 ? "Nothing matches these filters. Try removing one." : "Organizers with a public page appear here."}
          action={chips.length > 0 ? <Button variant="outline" onClick={clearAll}>Clear filters</Button> : undefined}
        />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {query.data.items.map((organizer) => <OrganizerCard key={organizer.id} organizer={organizer} />)}
        </ul>
      )}

      {totalPages > 1 && (
        <nav aria-label="Pagination" className="mt-10 flex items-center justify-center gap-3">
          <Button variant="outline" disabled={page <= 1} onClick={() => goToPage(page - 1)}>Previous</Button>
          <span className="text-sm text-muted-foreground">Page {page} of {totalPages}</span>
          <Button variant="outline" disabled={page >= totalPages} onClick={() => goToPage(page + 1)}>Next</Button>
        </nav>
      )}
    </main>
    <Footer />
  </div>;
}
