import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { useEventSummary } from "@/hooks/useEvents";
import { useExhibitionStalls } from "@/hooks/exhibitor/useExhibitions";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import { eventKpis } from "@/lib/eventKpis";
import { cn } from "@/lib/utils";

/** Live numbers on the event hub overview, from GET /api/events/:id/summary (tenant-scoped server-side). */
export default function EventKpiTiles({ eventId, exhibitionId }: { eventId: string; exhibitionId?: string }) {
  const { data, isLoading, isError, refetch, isFetching } = useEventSummary(eventId);
  const { user } = useAuth();
  const stalls = useExhibitionStalls(hasOrganizerPermission(user?.roles, "stall:manage") ? exhibitionId : undefined);

  if (isLoading) {
    return (
      <div className="grid gap-4 grid-cols-2 lg:grid-cols-4" aria-busy="true" aria-label="Loading event numbers">
        {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-24 w-full" />)}
      </div>
    );
  }
  if (isError || !data) {
    return (
      <Card role="alert">
        <CardContent className="pt-6 flex flex-wrap items-center justify-between gap-3 text-sm">
          <p className="text-muted-foreground">Event numbers couldn't be loaded.</p>
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>{isFetching ? "Retrying..." : "Try again"}</Button>
        </CardContent>
      </Card>
    );
  }

  const tiles = eventKpis(data, stalls.data?.length);
  return (
    <section aria-label="Event numbers">
      {/* One row on a wide screen; on a phone an odd last tile takes the whole row instead of leaving a gap. */}
      <dl className={cn("grid grid-cols-2 gap-3 lg:gap-4 [&>*:last-child:nth-child(odd)]:col-span-2 lg:[&>*:last-child:nth-child(odd)]:col-span-1", tiles.length === 5 ? "lg:grid-cols-5" : "lg:grid-cols-4")}>
        {tiles.map((tile) => (
          <Card key={tile.key} data-testid={`event-kpi-${tile.key}`}>
            <CardContent className="pt-5 pb-5">
              <dt className="text-sm text-muted-foreground">{tile.label}</dt>
              <dd className="mt-1 font-display text-2xl font-semibold tabular-nums">{tile.value}</dd>
              {tile.hint && <dd className="mt-0.5 text-xs text-muted-foreground">{tile.hint}</dd>}
            </CardContent>
          </Card>
        ))}
      </dl>
    </section>
  );
}
