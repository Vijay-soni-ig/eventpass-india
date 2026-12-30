import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Search, Store, BadgeCheck, MapPin, Plus, Check } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { usePublicExhibitionExhibitors } from "@/hooks/usePublicExhibitions";
import { useWideScreen } from "@/hooks/useWideScreen";
import { MAX_ROUTE_STOPS, toggleRouteStop, useMyRoute } from "@/lib/myRoute";

/** Companies shown before "See all". */
/** How many are shown first: fewer on a phone, where each one takes a row of its own. */
const FIRST = { wide: 6, phone: 4 };

// Phase 24 — public exhibitor directory. Only `status: "confirmed"`
// participations are ever returned by the backing endpoint (see
// GET /api/public/exhibitions/:id/exhibitors), so an "applied but not yet
// approved" or "cancelled" exhibitor can never appear here — tenant
// isolation and participation-status filtering are both enforced server-
// side, this component only presents what the API already scoped down.
export function ExhibitorDirectory({ exhibitionId, map, onFindStall }: { exhibitionId: string; /** The hall in small, beside the list. */ map?: ReactNode; /** Called with a stall id when a visitor asks to see an exhibitor's stall on the map. */ onFindStall?: (stallId: string) => void }) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  // Search runs on the server so it covers every page, not only the one on screen; typing is debounced.
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  const { data, isLoading, isError, refetch, isPlaceholderData } = usePublicExhibitionExhibitors(exhibitionId, page, query);
  const route = useMyRoute(exhibitionId);
  // The section is hidden for an event with no confirmed exhibitors at all, but a search that finds nothing must keep it visible.
  const [hasAny, setHasAny] = useState(false);
  const [all, setAll] = useState(false);
  // The products to narrow by, kept from the whole list while a search is on.
  const [products, setProducts] = useState<string[]>([]);
  useEffect(() => {
    if (data && data.total > 0) setHasAny(true);
    if (data?.products && !query && !isPlaceholderData) setProducts(data.products);
  }, [data, query, isPlaceholderData]);

  const found = data?.exhibitors ?? [];
  // A search shows everything it finds; otherwise the first few until the visitor asks for all.
  const first = useWideScreen() ? FIRST.wide : FIRST.phone;
  const full = all || !!query;
  const filtered = full ? found : found.slice(0, first);

  if (isLoading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle as="h2">Exhibitors</CardTitle>
        </CardHeader>
        <CardContent>
          <LoadingState label="Loading exhibitors..." />
        </CardContent>
      </Card>
    );
  }

  if (isError) {
    return (
      <Card>
        <CardHeader>
          <CardTitle as="h2">Exhibitors</CardTitle>
        </CardHeader>
        <CardContent>
          <ErrorState title="Couldn't load exhibitors" onRetry={() => refetch()} />
        </CardContent>
      </Card>
    );
  }

  // No confirmed exhibitors at all (not even before filtering) — hide the
  // whole section rather than showing an empty directory for an event that
  // simply has no exhibitors yet, per "do not show empty sections".
  if (!data || (data.total === 0 && !hasAny && !query)) return null;

  const totalPages = Math.max(1, Math.ceil(data.total / data.pageSize));

  const pick = (product: string) => {
    const next = search === product ? "" : product;
    setSearch(next);
    setQuery(next);
    setPage(1);
  };

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-baseline justify-between gap-2 space-y-0">
        <CardTitle as="h2">Exhibitors</CardTitle>
        <p className="text-sm text-muted-foreground" aria-live="polite">{query ? `${data.total} found` : data.total}</p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
          <Input
            placeholder="Search by company or product"
            aria-label="Search exhibitors"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
        {products.length > 1 && (
          <div className="flex gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0" role="group" aria-label="Show exhibitors by product">
            {products.map((product) => (
              <Button key={product} type="button" variant="outline" size="sm" className={cn("min-h-11 shrink-0 md:min-h-9", search === product && "border-primary bg-primary/10 text-primary hover:bg-primary/10 hover:text-primary")} aria-pressed={search === product} onClick={() => pick(product)}>{product}</Button>
            ))}
          </div>
        )}

        <div className={cn("grid gap-5", map && !full && "md:grid-cols-2")}>
          {map && <div className={cn("min-w-0", !full && "md:order-2")}>{map}</div>}
          {filtered.length === 0 ? (
            <EmptyState icon={Store} title="No exhibitors match your search" />
          ) : (
            <ul className={cn("min-w-0 divide-y", (full || !map) && "md:grid md:grid-cols-2 md:gap-x-8 md:divide-y-0")}>
              {filtered.map((exhibitor) => {
                const name = exhibitor.business.companyName ?? "Unnamed exhibitor";
                const stalls = onFindStall ? exhibitor.stalls ?? [] : [];
                // "My route": the first stall stands for the exhibitor; the map plans the walk.
                const routeStall = stalls[0];
                const onRoute = !!routeStall && route.includes(routeStall.id);
                const routeFull = !onRoute && route.length >= MAX_ROUTE_STOPS;
                const routeText = onRoute ? "On my route" : routeFull ? `${MAX_ROUTE_STOPS} stops already` : "Add to my route";
                const shows = exhibitor.business.products || exhibitor.business.businessType;
                return (
                  <li key={exhibitor.id} className={cn("flex min-w-0 items-center gap-3 py-3 first:pt-0", (full || !map) && "md:border-b md:first:pt-3")}>
                    <Avatar className="h-10 w-10 shrink-0 rounded-lg border border-border">
                      <AvatarImage src={exhibitor.business.logoUrl ?? undefined} alt="" className="object-contain" />
                      <AvatarFallback className="rounded-lg font-display font-semibold">{name.charAt(0)}</AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 flex-1">
                      <p className="flex items-start gap-1 font-medium">
                        <span className="min-w-0 break-words">{exhibitor.business.hasPage ? <Link to={`/exhibitor-directory/${exhibitor.business.id}`} className="hover:text-primary hover:underline">{name}</Link> : name}</span>
                        {exhibitor.business.kycStatus === "verified" && (
                          <BadgeCheck className="mt-0.5 h-4 w-4 shrink-0 text-success-ink" aria-label="Verified exhibitor" />
                        )}
                      </p>
                      {shows && <p className={cn("break-words text-sm text-muted-foreground", full ? "line-clamp-2" : "line-clamp-1")}>{shows}</p>}
                      {full && routeStall && (
                        <Button
                          type="button"
                          variant="link"
                          className="min-h-11 gap-1.5 p-0 text-sm md:min-h-0 md:h-8"
                          aria-pressed={onRoute}
                          aria-label={`${routeText}, ${name}`}
                          disabled={routeFull}
                          onClick={() => toggleRouteStop(exhibitionId, routeStall.id)}
                        >
                          {onRoute ? <Check className="h-4 w-4" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
                          {routeText}
                        </Button>
                      )}
                    </div>
                    <div className="flex max-w-[45%] shrink-0 flex-col items-end">
                      {stalls.length === 0 && exhibitor.boothNumber && <span className="text-sm text-muted-foreground">Stall {exhibitor.boothNumber}</span>}
                      {stalls.map((stall) => (
                        <Button
                          key={stall.id}
                          type="button"
                          variant="ghost"
                          className="-mr-2 gap-1.5 px-2 text-sm text-primary hover:text-primary"
                          onClick={() => onFindStall?.(stall.id)}
                          aria-label={stall.code ? `Stall ${stall.code}, find ${name} on the map` : `On the map, find ${name}`}
                        >
                          <MapPin className="hidden h-4 w-4 shrink-0 sm:block" aria-hidden="true" />
                          <span className="truncate">{stall.code ? `Stall ${stall.code}` : "On the map"}</span>
                        </Button>
                      ))}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {full && totalPages > 1 && (
          <div className="flex items-center justify-center gap-3 pt-2">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              Previous
            </Button>
            <span className="text-sm text-muted-foreground">
              Page {page} of {totalPages}
            </span>
            <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
              Next
            </Button>
          </div>
        )}
        {!query && data.total > first && (
          <Button type="button" variant="outline" className="w-full" aria-expanded={all} onClick={() => { setAll(!all); setPage(1); }}>{all ? "Show fewer" : `See all ${data.total} exhibitors`}</Button>
        )}
      </CardContent>
    </Card>
  );
}
