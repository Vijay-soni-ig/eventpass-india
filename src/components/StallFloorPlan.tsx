import { sortByStallCode } from "@/lib/stallCodes";
import { useState } from 'react';
import { STALL_LEGEND_SWATCH, STALL_STATUS_CLASSES } from "@/components/floorplan/stallStatusPalette";
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Tooltip, TooltipContent, TooltipTrigger, TooltipProvider } from '@/components/ui/tooltip';
import { Building2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { Stall } from '@/types/exhibitor';

interface StallFloorPlanProps {
  exhibitionId: string;
  exhibitionTitle?: string;
  /** Leave out the "Floor Plan" heading when the page already names the section. */
  hideTitle?: boolean;
  stalls: Stall[];
  // Stalls are never purchased directly by a visitor — they're allocated to
  // exhibitor businesses through the apply -> organizer-approves -> select-
  // stall workflow. When the viewer is eligible to apply, pass the same
  // apply handler the page's own "Apply to exhibit" CTA uses, so clicking a
  // stall here starts that real flow instead of a dead-end "book this stall"
  // action. When omitted, the panel shows an explanatory note instead of a
  // button (e.g. the viewer already has an application, or is the organizer
  // previewing their own listing).
  onApply?: () => void;
  canApply?: boolean;
  applyPending?: boolean;
}

const StallFloorPlan = ({ exhibitionTitle, hideTitle = false, stalls: unsortedStalls, onApply, canApply, applyPending }: StallFloorPlanProps) => {
  const stalls = sortByStallCode(unsortedStalls);
  const [selectedStall, setSelectedStall] = useState<Stall | null>(null);

  const availableCount = stalls.filter((s) => s.status === 'available').length;
  const reservedCount = stalls.filter((s) => s.status === 'reserved').length;
  const soldCount = stalls.filter((s) => s.status === 'sold').length;

  const getStallStyles = (stall: Stall) => {
    const baseStyles =
      'relative flex items-center justify-center w-20 h-20 md:w-24 md:h-24 rounded-md border-2 cursor-pointer transition-all duration-200 hover:scale-105';

    const statusStyles = {
      ...STALL_STATUS_CLASSES,
    } as const;

    const selectedStyles = selectedStall?.id === stall.id ? 'ring-2 ring-primary ring-offset-2 ring-offset-background' : '';

    return cn(baseStyles, statusStyles[stall.status], selectedStyles);
  };

  const formatPrice = (price: string | number) => {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 0,
    }).format(Number(price));
  };

  if (stalls.length === 0) {
    return null;
  }
  // The price is the first thing an exhibitor asks, so it doesn't wait for a stall to be pressed.
  const prices = stalls.filter((s) => s.status === 'available').map((s) => Number(s.price)).filter(Number.isFinite);
  const cheapest = prices.length > 0 ? Math.min(...prices) : null;
  const priceLine = cheapest === null ? null : Math.max(...prices) > cheapest ? `Stalls from ${formatPrice(cheapest)}` : `${formatPrice(cheapest)} a stall`;

  return (
    <TooltipProvider>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          {!hideTitle && <div>
            <h3 className="text-xl font-semibold text-foreground">Floor plan</h3>
            {exhibitionTitle && (
              <p className="text-sm text-muted-foreground">{exhibitionTitle}</p>
            )}
          </div>}

          {priceLine && <p className="font-medium">{priceLine}</p>}

          {/* Legend. The public list holds free stalls only, so "Sold (0)" would be untrue: a status shows when it occurs. */}
          <div className="flex flex-wrap gap-4">
            <div className="flex items-center gap-2">
              <div className={`w-4 h-4 rounded border ${STALL_LEGEND_SWATCH.available}`}></div>
              <span className="text-sm text-muted-foreground">Available ({availableCount})</span>
            </div>
            {reservedCount > 0 && <div className="flex items-center gap-2">
              <div className={`w-4 h-4 rounded border ${STALL_LEGEND_SWATCH.reserved}`}></div>
              <span className="text-sm text-muted-foreground">Reserved ({reservedCount})</span>
            </div>}
            {soldCount > 0 && <div className="flex items-center gap-2">
              <div className={`w-4 h-4 rounded border ${STALL_LEGEND_SWATCH.sold}`}></div>
              <span className="text-sm text-muted-foreground">Sold ({soldCount})</span>
            </div>}
          </div>
        </div>

        {/* Floor Plan Grid */}
        <div className="bg-muted/30 rounded-xl p-6 border border-border">
          <div className="flex flex-wrap justify-center gap-3">
            {stalls.map((stall) => (
              <Tooltip key={stall.id}>
                <TooltipTrigger asChild>
                  <button
                    className={getStallStyles(stall)}
                    onClick={() => stall.status === 'available' && setSelectedStall(stall)}
                    disabled={stall.status !== 'available'}
                  >
                    <span className="text-xs md:text-sm font-medium text-foreground">
                      {stall.code ?? stall.stallType}
                    </span>
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  <div className="text-sm">
                    <p className="font-medium">Stall {stall.code ?? stall.id.slice(0, 6)}</p>
                    <p className="text-muted-foreground capitalize">{stall.stallType} • {stall.status}</p>
                    {stall.status === 'available' && (
                      <p className="text-primary font-medium">{formatPrice(stall.price)}</p>
                    )}
                  </div>
                </TooltipContent>
              </Tooltip>
            ))}
          </div>
        </div>

        {/* Selected Stall Details */}
        {selectedStall && (
          <div className="bg-card rounded-lg border border-border p-4 animate-in fade-in slide-in-from-bottom-2">
            <div className="flex items-start justify-between">
              <div>
                <h4 className="font-semibold text-foreground">Stall {selectedStall.code ?? selectedStall.id.slice(0, 6)}</h4>
                <p className="text-sm text-muted-foreground capitalize">
                  {selectedStall.stallType} stall • {selectedStall.status}
                </p>
              </div>
              <div className="text-right">
                <p className="text-2xl font-bold text-primary">{formatPrice(selectedStall.price)}</p>
                <p className="text-xs text-muted-foreground">per event</p>
              </div>
            </div>

            {onApply ? (
              <>
                <p className="text-sm text-muted-foreground mt-4">
                  You pick and pay for a stall after the organizer approves you. This one may be taken by then.
                </p>
                <Button className="mt-3 w-full gap-2" onClick={onApply} disabled={applyPending}>
                  <Building2 className="w-4 h-4" />
                  {applyPending ? "Applying..." : "Apply to exhibit"}
                </Button>
              </>
            ) : (
              <p className="text-sm text-muted-foreground mt-4">
                {canApply === false
                  ? "Stalls are allocated to approved exhibitors through the application process."
                  : "You already applied here. See where it stands in My bookings."}
              </p>
            )}
          </div>
        )}
      </div>
    </TooltipProvider>
  );
};

export default StallFloorPlan;
