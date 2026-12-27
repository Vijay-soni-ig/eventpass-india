import { useEffect, useRef, useState } from "react";
import { Store } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { LoadingState } from "@/components/ui/loading-state";
import { StallFacilities } from "@/components/floorplan/StallFacilities";
import { stallSummary } from "@/components/floorplan/floorPlanView";
import { useParticipationStalls, type Participation, type StallChoice } from "@/hooks/exhibitor/useParticipations";
import { useReserveStall } from "@/hooks/exhibitor/useReserveStall";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

const codeOf = (stall: Pick<StallChoice, "id" | "code">) => stall.code ?? stall.id.slice(0, 6);
const placeOf = (stall: StallChoice) => [stall.hall, stall.zone].filter(Boolean).join(" · ");

/** The stalls an exhibitor can take, as a list: beside the map, and in its place when there is no map. */
export function ParticipationStallList({ participation, blockedReason, onReserved }: {
  participation: Participation;
  /** Why nothing can be reserved now; the list is then only for looking. */
  blockedReason: string | null;
  onReserved: (participationId: string) => void;
}) {
  const { data: stalls, isLoading, isError, refetch } = useParticipationStalls(participation.id);
  const { reserve, reserving, labels } = useReserveStall(participation, onReserved);
  // Tapping a stall only selects it; reserving is a separate, explicit step.
  const [selected, setSelected] = useState<StallChoice | null>(null);
  const detailsRef = useRef<HTMLDivElement | null>(null);
  const live = selected && stalls?.find((stall) => stall.id === selected.id);

  // On a phone the details open below the list, out of sight.
  const selectedId = selected?.id;
  useEffect(() => {
    if (selectedId) detailsRef.current?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  if (isLoading) return <LoadingState label="Loading stalls..." />;
  if (isError || !stalls) {
    return <ErrorState title="Couldn't load the stall list" description="Try again to see which stalls are free now." onRetry={() => void refetch()} />;
  }
  if (stalls.length === 0) {
    return <EmptyState icon={Store} title="No stalls available" description="Every stall is taken right now. One may free up later, so check back or contact the organizer." />;
  }
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">{stalls.length} available, cheapest first</p>
      <div className="grid max-h-80 grid-cols-2 gap-3 overflow-y-auto p-0.5 sm:grid-cols-3" role="group" aria-label="Available stalls">
        {stalls.map((stall) => (
          <button
            key={stall.id}
            type="button"
            onClick={() => setSelected(stall)}
            aria-pressed={selectedId === stall.id}
            disabled={reserving}
            className={cn(
              "rounded-lg border-2 p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
              selectedId === stall.id ? "border-primary bg-primary/5" : "border-border hover:border-primary/50",
            )}
          >
            <p className="font-mono font-semibold">{codeOf(stall)}</p>
            <p className="text-xs text-muted-foreground">{stallSummary(stall)}</p>
            {placeOf(stall) && <p className="text-xs text-muted-foreground">{placeOf(stall)}</p>}
            <p className="mt-1 text-sm font-medium">{formatMoney(stall.price)}</p>
            {stall.heldForYou && <p className="mt-1 text-xs font-medium text-success-ink">Held for you</p>}
          </button>
        ))}
      </div>
      <div ref={detailsRef} aria-live="polite">
        {selected && !live && (
          <p className="rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm">Stall {codeOf(selected)} is no longer free. Choose another one.</p>
        )}
        {live && (
          <div className="rounded-lg border border-border bg-card p-4 shadow-sm">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="font-semibold">Stall {codeOf(live)}</h3>
                <p className="text-sm text-muted-foreground">{stallSummary(live)}</p>
                {placeOf(live) && <p className="text-sm text-muted-foreground">{placeOf(live)}</p>}
              </div>
              <p className="text-xl font-semibold text-primary">{formatMoney(live.price)}</p>
            </div>
            <StallFacilities stall={live} />
            {blockedReason ? (
              <p role="note" className="mt-3 rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">{blockedReason}</p>
            ) : (
              <>
                <Button className="mt-3 h-12 w-full gap-2" onClick={() => reserve(live.id)} disabled={reserving}>
                  <Store className="h-4 w-4" aria-hidden="true" />
                  {reserving ? labels.busy : labels.action}
                </Button>
                <p className="mt-2 text-center text-xs text-muted-foreground">{labels.note}</p>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
