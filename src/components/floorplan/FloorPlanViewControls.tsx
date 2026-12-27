import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PhoneFilters } from "@/components/ui/phone-filters";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { PublicStallSummary } from "@/hooks/usePublicExhibitions";
import { STALL_FEATURE_LABELS } from "@/lib/stallFeatures";
import {
  ALL_SIZES,
  BAND_ALPHA,
  DEFAULT_VIEW,
  bookedPercent,
  categoryLegend,
  distinctSizes,
  distinctZones,
  findStallByQuery,
  formatPrice,
  isFiltered,
  featuresInUse,
  toggleFeature,
  priceRange,
  type MapView,
  type TypeFilter,
} from "./floorPlanView";

interface FloorPlanViewControlsProps {
  stalls: PublicStallSummary[];
  view: MapView;
  onChange: (view: MapView) => void;
  /** Stalls that pass the current filters, for the "N of M shown" line. */
  shownCount: number;
  /** Called when the typed text is exactly a stall code and Enter is pressed, so the map can open that stall. */
  onJump?: (stall: PublicStallSummary) => void;
}

const TYPE_LABELS: Record<Exclude<TypeFilter, "all">, string> = { premium: "Premium", standard: "Standard", basic: "Basic", corner: "Corner", island: "Island" };

export function FloorPlanViewControls({ stalls, view, onChange, shownCount, onJump }: FloorPlanViewControlsProps) {
  const range = priceRange(stalls);
  const types = (Object.keys(TYPE_LABELS) as Array<Exclude<TypeFilter, "all">>).filter((t) => stalls.some((s) => s.stallType === t));
  const filtered = isFiltered(view);
  const sizes = distinctSizes(stalls);
  const featureChoices = featuresInUse(stalls);
  const allPrices = stalls.map((s) => Number(s.price)).filter(Number.isFinite);
  const topPrice = allPrices.length ? Math.max(...allPrices) : 0;
  const hasZones = distinctZones(stalls).length > 0;

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Colour the map by">
          <span className="w-full text-xs font-medium text-muted-foreground sm:w-auto">Colour by</span>
          <Button
            type="button"
            size="sm"
            variant={view.mode === "status" ? "secondary" : "outline"}
            aria-pressed={view.mode === "status"}
            className="h-11 md:h-8"
            onClick={() => onChange({ ...view, mode: "status" })}
          >
            Status
          </Button>
          <Button
            type="button"
            size="sm"
            variant={view.mode === "price" ? "secondary" : "outline"}
            aria-pressed={view.mode === "price"}
            className="h-11 md:h-8"
            onClick={() => onChange({ ...view, mode: "price" })}
          >
            Price
          </Button>
          <Button
            type="button"
            size="sm"
            variant={view.mode === "type" ? "secondary" : "outline"}
            aria-pressed={view.mode === "type"}
            className="h-11 md:h-8"
            onClick={() => onChange({ ...view, mode: "type" })}
          >
            Type
          </Button>
          {hasZones && (
            <Button
              type="button"
              size="sm"
              variant={view.mode === "zone" ? "secondary" : "outline"}
              aria-pressed={view.mode === "zone"}
              className="h-11 md:h-8"
              onClick={() => onChange({ ...view, mode: "zone" })}
            >
              Zone
            </Button>
          )}
        </div>

        <div className="relative w-full sm:w-60">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            aria-label="Find a stall by code or exhibitor name"
            placeholder="Stall or company, e.g. A-12"
            className="h-11 pl-8 md:h-8"
            value={view.query}
            maxLength={40}
            onChange={(e) => onChange({ ...view, query: e.target.value })}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              const match = findStallByQuery(stalls, view.query);
              if (match) onJump?.(match);
            }}
          />
        </div>

        <PhoneFilters active={view.maxPrice !== null || view.size !== ALL_SIZES || view.type !== "all" || view.features.length > 0}>
        {topPrice > 0 && (
          <div className="flex items-center gap-2">
            <Label htmlFor="floor-plan-max-price" className="text-xs font-medium text-muted-foreground">
              Max price
            </Label>
            <Input
              id="floor-plan-max-price"
              type="number"
              inputMode="numeric"
              min={0}
              step={500}
              placeholder="Any"
              className="h-11 w-28 md:h-8"
              value={view.maxPrice ?? ""}
              onChange={(e) => {
                const value = e.target.value.trim();
                const number = Number(value);
                onChange({ ...view, maxPrice: value === "" || !Number.isFinite(number) || number < 0 ? null : number });
              }}
            />
          </div>
        )}

        {sizes.length > 1 && (
          <div className="flex items-center gap-2">
            <Label htmlFor="floor-plan-size-filter" className="text-xs font-medium text-muted-foreground">
              Size
            </Label>
            <Select value={view.size} onValueChange={(value) => onChange({ ...view, size: value })}>
              <SelectTrigger id="floor-plan-size-filter" className="h-11 md:h-8 w-[130px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_SIZES}>All sizes</SelectItem>
                {sizes.map((size) => (
                  <SelectItem key={size} value={size}>
                    {size}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {featureChoices.length > 0 && (
          <fieldset className="flex flex-wrap items-center gap-2">
            <legend className="sr-only">Facilities</legend>
            <span className="text-xs font-medium text-muted-foreground" aria-hidden="true">
              Facilities
            </span>
            {featureChoices.map((feature) => (
              <Button
                key={feature}
                type="button"
                size="sm"
                variant={view.features.includes(feature) ? "secondary" : "outline"}
                className="h-11 md:h-8"
                aria-pressed={view.features.includes(feature)}
                onClick={() => onChange({ ...view, features: toggleFeature(view.features, feature) })}
              >
                {STALL_FEATURE_LABELS[feature]}
              </Button>
            ))}
          </fieldset>
        )}

        {types.length > 1 && (
          <div className="flex items-center gap-2">
            <Label htmlFor="floor-plan-type-filter" className="text-xs font-medium text-muted-foreground">
              Type
            </Label>
            <Select value={view.type} onValueChange={(value) => onChange({ ...view, type: value as TypeFilter })}>
              <SelectTrigger id="floor-plan-type-filter" className="h-11 md:h-8 w-[130px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All types</SelectItem>
                {types.map((t) => (
                  <SelectItem key={t} value={t}>
                    {TYPE_LABELS[t]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        </PhoneFilters>

        <div className="flex items-center gap-2">
          <Switch
            id="floor-plan-available-only"
            aria-labelledby="floor-plan-available-only-label"
            checked={view.availableOnly}
            onCheckedChange={(checked) => onChange({ ...view, availableOnly: checked })}
          />
          <Label id="floor-plan-available-only-label" htmlFor="floor-plan-available-only" className="text-sm">
            Available only
          </Label>
        </div>

        {filtered && (
          <Button type="button" size="sm" variant="ghost" className="h-11 md:h-8" onClick={() => onChange({ ...DEFAULT_VIEW, mode: view.mode })}>
            Clear filters
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        {view.mode === "price" ? (
          range ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground" aria-label="Price scale">
              <span className="tabular-nums">{formatPrice(range.min)}</span>
              <div className="flex overflow-hidden rounded border border-border" aria-hidden>
                {BAND_ALPHA.map((alpha, i) => (
                  <div key={i} className="h-3 w-6" style={{ backgroundColor: `hsl(var(--primary) / ${alpha})` }} />
                ))}
              </div>
              <span className="tabular-nums">{formatPrice(range.max)}</span>
              <span className="ml-1">Booked stalls are grey.</span>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">No stalls are available to price.</p>
          )
        ) : view.mode === "type" || view.mode === "zone" ? (
          <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground" aria-label={view.mode === "type" ? "Stall types" : "Zones"}>
            {categoryLegend(view.mode, stalls).map((item) => (
              <li key={item.label} className="flex items-center gap-1.5">
                <span className="h-3 w-3 rounded-sm border" style={{ backgroundColor: item.colour.fill, borderColor: item.colour.solid }} aria-hidden />
                {item.label}
              </li>
            ))}
            <li>Booked stalls are grey.</li>
          </ul>
        ) : (
          <span />
        )}
        <p className="text-xs text-muted-foreground" aria-live="polite" data-testid="floor-plan-summary">
          {filtered ? `${shownCount} of ${stalls.length} stalls shown` : `${stalls.length} stalls`} · {bookedPercent(stalls)}% booked
        </p>
      </div>
    </div>
  );
}
