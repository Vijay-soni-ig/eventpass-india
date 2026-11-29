import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CalendarDays, Search, ArrowRight, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { usePublicEventCategories, usePublicEvents } from "@/hooks/usePublicEvents";
import { ExhibitionBrowseCard, ExhibitionBrowseCardSkeleton } from "@/components/exhibitor/ExhibitionBrowseCard";
import { ExhibitionFilterSheet } from "@/components/exhibitor/ExhibitionFilterSheet";
import { countActiveFilters, toPrice, type ExhibitionFilters } from "@/lib/exhibitionFilters";

const PAGE_SIZE = 12;
const SORTS = ["soonest", "newest", "title"] as const;

export default function DiscoverExhibitions() {
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get("q") ?? "";
  const sortParam = searchParams.get("sort");
  const filters = useMemo<ExhibitionFilters>(() => ({
    state: searchParams.get("state") ?? "",
    city: searchParams.get("city") ?? "",
    categoryId: searchParams.get("categoryId") ?? "",
    minPrice: searchParams.get("minPrice") ?? "",
    maxPrice: searchParams.get("maxPrice") ?? "",
    dateFrom: searchParams.get("dateFrom") ?? "",
    dateTo: searchParams.get("dateTo") ?? "",
    sort: SORTS.find((value) => value === sortParam) ?? "soonest",
  }), [searchParams, sortParam]);
  const page = Math.max(1, Number(searchParams.get("page")) || 1);

  const [searchDraft, setSearchDraft] = useState(q);
  const [sheetOpen, setSheetOpen] = useState(searchParams.get("filters") === "open");
  useEffect(() => setSearchDraft(q), [q]);

  const categoriesQuery = usePublicEventCategories();
  const eventsQuery = usePublicEvents({
    exhibitorEligible: true,
    q: q || undefined,
    state: filters.state || undefined,
    city: filters.city || undefined,
    minPrice: toPrice(filters.minPrice),
    maxPrice: toPrice(filters.maxPrice),
    categoryId: filters.categoryId || undefined,
    dateFrom: filters.dateFrom || undefined,
    dateTo: filters.dateTo || undefined,
    sort: filters.sort,
    page,
    limit: PAGE_SIZE,
  });

  const events = eventsQuery.data?.events ?? [];
  const total = eventsQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const activeFilterCount = countActiveFilters(filters);

  const writeParams = (updates: Record<string, string>) => {
    const next = new URLSearchParams(searchParams);
    next.delete("filters");
    next.delete("page");
    Object.entries(updates).forEach(([key, value]) => {
      if (value) next.set(key, value);
      else next.delete(key);
    });
    setSearchParams(next);
  };

  const applyFilters = (next: ExhibitionFilters) => writeParams({
    state: next.state,
    city: next.city.trim(),
    minPrice: next.minPrice.trim(),
    maxPrice: next.maxPrice.trim(),
    categoryId: next.categoryId,
    dateFrom: next.dateFrom,
    dateTo: next.dateTo,
    sort: next.sort === "soonest" ? "" : next.sort,
  });
  const clearAll = () => { setSearchDraft(""); setSearchParams(new URLSearchParams()); };
  const handleSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    writeParams({ q: searchDraft.trim() });
  };
  const goToPage = (value: number) => { const next = new URLSearchParams(searchParams); next.set("page", String(value)); setSearchParams(next); };

  return (
    <div className="w-full space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm font-medium text-primary">Exhibitor workspace</p>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Discover Events</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Find public events and exhibitions, review event information and apply to participate with your business.
          </p>
        </div>
        <div className="flex flex-wrap gap-4">
          <Link to="/exhibitor-dashboard/participations" className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary hover:underline md:min-h-0">
            My Bookings <ArrowRight className="h-4 w-4" />
          </Link>
          <Link to="/exhibitor-dashboard/event-applications" className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary hover:underline md:min-h-0">
            Event Applications <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </div>

      <form onSubmit={handleSearch} role="search" className="flex items-center gap-2 rounded-2xl border border-border bg-card p-2 shadow-sm">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            value={searchDraft}
            onChange={(event) => setSearchDraft(event.target.value)}
            placeholder="Search exhibitions, cities..."
            aria-label="Search events"
            className="h-11 border-0 bg-muted pl-9"
          />
        </div>
        <Button type="submit" className="h-11 shrink-0">Search</Button>
        <Button type="button" variant="outline" size="icon" className="relative h-11 w-11 shrink-0" aria-label={activeFilterCount ? `Filters (${activeFilterCount} active)` : "Filters"} onClick={() => setSheetOpen(true)}>
          <SlidersHorizontal className="h-4 w-4" />
          {activeFilterCount > 0 && <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[11px] font-semibold text-primary-foreground">{activeFilterCount}</span>}
        </Button>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {eventsQuery.isLoading ? "Loading events..." : `${total} ${total === 1 ? "exhibition" : "exhibitions"} found`}
        </p>
        {(q || activeFilterCount > 0) && (
          <Button type="button" variant="ghost" size="sm" className="min-h-11 md:min-h-8" onClick={clearAll}>Clear filters</Button>
        )}
      </div>

      {eventsQuery.isLoading ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, index) => <ExhibitionBrowseCardSkeleton key={index} />)}
        </div>
      ) : eventsQuery.isError ? (
        <ErrorState title="Couldn't load events" description="Your information has not been changed. Please retry." onRetry={() => void eventsQuery.refetch()} />
      ) : events.length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title="No eligible events found"
          description="Try another search or clear your filters. Only published events with exhibitor applications enabled or a linked exhibition are shown here."
          action={<Button variant="outline" onClick={clearAll}>Clear filters</Button>}
        />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {events.map((event) => <ExhibitionBrowseCard key={event.id} event={event} />)}
        </div>
      )}

      {!eventsQuery.isLoading && !eventsQuery.isError && totalPages > 1 && (
        <div className="flex items-center justify-center gap-3 border-t pt-4">
          <Button variant="outline" disabled={page <= 1} onClick={() => goToPage(page - 1)}>Previous</Button>
          <span className="text-sm text-muted-foreground">Page {page} of {totalPages}</span>
          <Button variant="outline" disabled={page >= totalPages} onClick={() => goToPage(page + 1)}>Next</Button>
        </div>
      )}

      <ExhibitionFilterSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        applied={filters}
        q={q}
        categories={(categoriesQuery.data?.categories ?? []).map(({ id, name }) => ({ id, name }))}
        onApply={applyFilters}
      />
    </div>
  );
}
