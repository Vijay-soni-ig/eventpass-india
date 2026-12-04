import type { ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PublicStallSummary } from "@/hooks/usePublicExhibitions";
import { MAX_COMPARE, formatPrice } from "./floorPlanView";

interface StallCompareProps {
  stalls: PublicStallSummary[];
  onRemove: (stallId: string) => void;
  onClear: () => void;
  /** Real floor area of a stall ("15 sq m"), when the plan is calibrated. */
  areaOf?: (stall: PublicStallSummary) => string | null;
  /** Extra control under each stall, e.g. a Reserve button. */
  renderAction?: (stall: PublicStallSummary) => ReactNode;
}

const label = (stall: PublicStallSummary) => stall.code ?? stall.id.slice(0, 6);

/** Side-by-side comparison of up to three stalls picked on the map, with the lowest price marked. */
export function StallCompare({ stalls, onRemove, onClear, areaOf, renderAction }: StallCompareProps) {
  if (stalls.length === 0) return null;
  const prices = stalls.map((s) => Number(s.price));
  const cheapest = stalls.length > 1 ? Math.min(...prices) : null;

  return (
    <section aria-label="Compare stalls" className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-semibold">
          Comparing {stalls.length} of {MAX_COMPARE} stalls
        </h4>
        <Button type="button" size="sm" variant="ghost" onClick={onClear}>
          Clear
        </Button>
      </div>
      <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${stalls.length}, minmax(0, 1fr))` }}>
        {stalls.map((stall) => {
          const price = Number(stall.price);
          return (
            <div key={stall.id} className="min-w-0 space-y-2 rounded-lg border border-border p-3">
              <div className="flex items-start justify-between gap-1">
                <p className="truncate font-mono font-semibold">{label(stall)}</p>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="-mr-2 -mt-2 h-8 w-8 shrink-0"
                  aria-label={`Remove stall ${label(stall)} from comparison`}
                  onClick={() => onRemove(stall.id)}
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
              <dl className="space-y-1 text-sm">
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Type</dt>
                  <dd className="capitalize">{stall.stallType ?? "Not set"}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Size</dt>
                  <dd>{stall.size?.trim() || "Not set"}</dd>
                </div>
                {areaOf?.(stall) && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-muted-foreground">Area</dt>
                    <dd>{areaOf(stall)}</dd>
                  </div>
                )}
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Status</dt>
                  <dd className="capitalize">{stall.status}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Price</dt>
                  <dd className="font-semibold text-primary">{formatPrice(price)}</dd>
                </div>
              </dl>
              {cheapest !== null && price === cheapest && <p className="text-xs font-medium text-success-ink">Lowest price</p>}
              {renderAction?.(stall)}
            </div>
          );
        })}
      </div>
    </section>
  );
}
