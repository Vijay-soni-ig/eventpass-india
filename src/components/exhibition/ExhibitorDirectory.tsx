import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Search, Store, BadgeCheck, MapPin, Plus, Check } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { usePublicExhibitionExhibitors } from "@/hooks/usePublicExhibitions";
import { MAX_ROUTE_STOPS, toggleRouteStop, useMyRoute } from "@/lib/myRoute";

// Phase 24 — public exhibitor directory. Only `status: "confirmed"`
// participations are ever returned by the backing endpoint (see
// GET /api/public/exhibitions/:id/exhibitors), so an "applied but not yet
// approved" or "cancelled" exhibitor can never appear here — tenant
// isolation and participation-status filtering are both enforced server-
// side, this component only presents what the API already scoped down.
export function ExhibitorDirectory({ exhibitionId, onFindStall }: { exhibitionId: string; /** Called with a stall id when a visitor asks to see an exhibitor's stall on the map. */ onFindStall?: (stallId: string) => void }) {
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
  const { data, isLoading, isError, refetch } = usePublicExhibitionExhibitors(exhibitionId, page, query);
  const route = useMyRoute(exhibitionId);
  // The section is hidden for an event with no confirmed exhibitors at all, but a search that finds nothing must keep it visible.
  const [hasAny, setHasAny] = useState(false);
  useEffect(() => {
    if (data && data.total > 0) setHasAny(true);
  }, [data]);

  const filtered = data?.exhibitors ?? [];

  if (isLoading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle as="h2">Who's exhibiting</CardTitle>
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
          <CardTitle as="h2">Who's exhibiting</CardTitle>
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

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-baseline justify-between gap-2 space-y-0">
        <CardTitle as="h2">Who's exhibiting</CardTitle>
        <p className="text-sm text-muted-foreground">{data.total} exhibitor{data.total === 1 ? "" : "s"}</p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            placeholder="Search exhibitors by name or product..."
            aria-label="Search exhibitors"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>

        {filtered.length === 0 ? (
          <EmptyState icon={Store} title="No exhibitors match your search" />
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {filtered.map((exhibitor) => {
              const name = exhibitor.business.companyName ?? "Unnamed exhibitor";
              const stalls = onFindStall ? exhibitor.stalls ?? [] : [];
              // "My route": the first stall stands for the exhibitor; the map plans the walk.
              const routeStall = stalls[0];
              const onRoute = !!routeStall && route.includes(routeStall.id);
              const routeFull = !onRoute && route.length >= MAX_ROUTE_STOPS;
              const routeText = onRoute ? "On my route" : routeFull ? `${MAX_ROUTE_STOPS} stops already` : "Add to my route";
              return (
                <li key={exhibitor.id} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar className="h-12 w-12 shrink-0 rounded-xl border border-border">
                      <AvatarImage src={exhibitor.business.logoUrl ?? undefined} alt="" className="object-contain" />
                      <AvatarFallback className="rounded-xl font-display font-semibold">{name.charAt(0)}</AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                      <p className="flex items-start gap-1 font-semibold">
                        <span className="min-w-0 break-words">{exhibitor.business.hasPage ? <Link to={`/exhibitor-directory/${exhibitor.business.id}`} className="hover:text-primary hover:underline">{name}</Link> : name}</span>
                        {exhibitor.business.kycStatus === "verified" && (
                          <BadgeCheck className="mt-0.5 h-4 w-4 shrink-0 text-success-ink" aria-label="Verified exhibitor" />
                        )}
                      </p>
                      {exhibitor.business.products ? <p className="line-clamp-2 break-words text-sm text-muted-foreground">{exhibitor.business.products}</p> : exhibitor.business.businessType && <p className="truncate text-sm text-muted-foreground">{exhibitor.business.businessType}</p>}
                    </div>
                  </div>
                  {(exhibitor.boothNumber || stalls.length > 0) && (
                    <div className="mt-auto flex flex-wrap items-center gap-x-1">
                      {exhibitor.boothNumber && <Badge variant="secondary" className="mr-1">Booth {exhibitor.boothNumber}</Badge>}
                      {routeStall && (
                        <Button
                          type="button"
                          variant="ghost"
                          className="gap-1.5 px-2 text-sm text-primary hover:text-primary"
                          aria-pressed={onRoute}
                          aria-label={`${routeText}, ${name}`}
                          disabled={routeFull}
                          onClick={() => toggleRouteStop(exhibitionId, routeStall.id)}
                        >
                          {onRoute ? <Check className="h-4 w-4" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
                          {routeText}
                        </Button>
                      )}
                      {stalls.map((stall) => (
                        <Button
                          key={stall.id}
                          type="button"
                          variant="ghost"
                          className="gap-1.5 px-2 text-sm text-primary hover:text-primary"
                          onClick={() => onFindStall?.(stall.id)}
                          aria-label={`Find ${name} on the map${stall.code ? `, stall ${stall.code}` : ""}`}
                        >
                          <MapPin className="h-4 w-4" aria-hidden="true" />
                          {stalls.length > 1 && stall.code ? `Stall ${stall.code}` : "Find on map"}
                        </Button>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {totalPages > 1 && (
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
      </CardContent>
    </Card>
  );
}
