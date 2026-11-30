import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { EMPTY_FILTERS, toPrice, type ExhibitionFilters } from "@/lib/exhibitionFilters";
import { usePublicEventFilterOptions, usePublicEvents, type PublicEventParams } from "@/hooks/usePublicEvents";

const QUICK_RANGES: Array<{ label: string; min: string; max: string }> = [
  { label: "Under ₹50K", min: "", max: "50000" },
  { label: "₹50K – ₹1L", min: "50000", max: "100000" },
  { label: "₹1L – ₹2L", min: "100000", max: "200000" },
  { label: "Above ₹2L", min: "200000", max: "" },
];

const ALL = "__all__";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  applied: ExhibitionFilters;
  /** Search text is kept outside the sheet; it narrows the live result count. */
  q: string;
  categories: Array<{ id: string; name: string }>;
  onApply: (filters: ExhibitionFilters) => void;
}

function Chip({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={cn(
        "min-h-11 rounded-full px-4 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary md:min-h-9",
        selected ? "bg-primary text-primary-foreground" : "bg-muted text-foreground hover:bg-muted/70",
      )}
    >
      {children}
    </button>
  );
}

const SORTS: Array<{ value: ExhibitionFilters["sort"]; label: string }> = [
  { value: "soonest", label: "Upcoming first" },
  { value: "newest", label: "Recently published" },
  { value: "title", label: "Name A–Z" },
];

/**
 * Bottom-sheet filters for exhibitor discovery. Edits are held in a draft and only
 * applied on "Apply Filters", and the button shows how many events the draft matches.
 */
export function ExhibitionFilterSheet({ open, onOpenChange, applied, q, categories, onApply }: Props) {
  const [draft, setDraft] = useState<ExhibitionFilters>(applied);
  useEffect(() => { if (open) setDraft(applied); }, [open, applied]);
  const options = usePublicEventFilterOptions();

  const min = toPrice(draft.minPrice);
  const max = toPrice(draft.maxPrice);
  const priceInvalid = min !== undefined && max !== undefined && min > max;

  const params: PublicEventParams = {
    exhibitorEligible: true,
    q: q || undefined,
    state: draft.state || undefined,
    city: draft.city.trim() || undefined,
    categoryId: draft.categoryId || undefined,
    minPrice: priceInvalid ? undefined : min,
    maxPrice: priceInvalid ? undefined : max,
    dateFrom: draft.dateFrom || undefined,
    dateTo: draft.dateTo || undefined,
    sort: draft.sort,
    limit: 1,
  };
  const preview = usePublicEvents(params, open && !priceInvalid);
  const matchLabel = priceInvalid || preview.isError ? "Apply Filters" : preview.data ? `Apply Filters (${preview.data.total} ${preview.data.total === 1 ? "result" : "results"})` : "Apply Filters";
  const set = <K extends keyof ExhibitionFilters>(key: K, value: ExhibitionFilters[K]) => setDraft((current) => ({ ...current, [key]: value }));
  const quickSelected = (range: { min: string; max: string }) => draft.minPrice === range.min && draft.maxPrice === range.max;
  const cities = options.data?.cities ?? [];
  const states = options.data?.states ?? [];

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="mx-auto flex max-h-[90vh] w-full max-w-xl flex-col gap-0 rounded-t-3xl p-0">
        <SheetHeader className="flex-row items-center justify-between space-y-0 border-b border-border px-5 py-4 pr-12 text-left">
          <div>
            <SheetTitle>Filters</SheetTitle>
            <SheetDescription className="sr-only">Narrow the exhibitions you can apply to.</SheetDescription>
          </div>
          <Button type="button" variant="ghost" size="sm" className="min-h-11 md:min-h-8" onClick={() => setDraft(EMPTY_FILTERS)}>Clear All</Button>
        </SheetHeader>

        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
          {states.length > 0 && (
            <div className="space-y-2">
              <Label htmlFor="filter-state">State</Label>
              <Select value={draft.state || ALL} onValueChange={(value) => set("state", value === ALL ? "" : value)}>
                <SelectTrigger id="filter-state" className="h-11"><SelectValue placeholder="Select state" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All states</SelectItem>
                  {states.map((state) => <SelectItem key={state} value={state}>{state}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="filter-city">City</Label>
            {cities.length > 0 ? (
              <Select value={draft.city || ALL} onValueChange={(value) => set("city", value === ALL ? "" : value)}>
                <SelectTrigger id="filter-city" className="h-11"><SelectValue placeholder="Select city" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All cities</SelectItem>
                  {/* An applied city that no longer has events must stay visible so it can be cleared. */}
                  {draft.city && !cities.includes(draft.city) && <SelectItem value={draft.city}>{draft.city}</SelectItem>}
                  {cities.map((city) => <SelectItem key={city} value={city}>{city}</SelectItem>)}
                </SelectContent>
              </Select>
            ) : (
              <Input id="filter-city" value={draft.city} onChange={(event) => set("city", event.target.value)} placeholder="e.g. Ahmedabad" className="h-11" />
            )}
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Industry</legend>
            <div className="flex flex-wrap gap-2">
              <Chip selected={!draft.categoryId} onClick={() => set("categoryId", "")}>All Industries</Chip>
              {categories.map((category) => (
                <Chip key={category.id} selected={draft.categoryId === category.id} onClick={() => set("categoryId", category.id)}>{category.name}</Chip>
              ))}
            </div>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="text-sm font-medium">Stall price range (₹)</legend>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="filter-min" className="sr-only">Minimum price</Label>
                <Input id="filter-min" inputMode="numeric" type="number" min={0} placeholder="Min" value={draft.minPrice} onChange={(event) => set("minPrice", event.target.value)} className="h-11" aria-invalid={priceInvalid} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="filter-max" className="sr-only">Maximum price</Label>
                <Input id="filter-max" inputMode="numeric" type="number" min={0} placeholder="Max" value={draft.maxPrice} onChange={(event) => set("maxPrice", event.target.value)} className="h-11" aria-invalid={priceInvalid} />
              </div>
            </div>
            {priceInvalid && <p role="alert" className="text-sm text-destructive">Minimum price must not be above the maximum.</p>}
            <div className="flex flex-wrap gap-2" aria-label="Quick price ranges">
              {QUICK_RANGES.map((range) => (
                <Chip key={range.label} selected={quickSelected(range)} onClick={() => setDraft((current) => (quickSelected(range) ? { ...current, minPrice: "", maxPrice: "" } : { ...current, minPrice: range.min, maxPrice: range.max }))}>
                  {range.label}
                </Chip>
              ))}
            </div>
          </fieldset>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="filter-from">From date</Label>
              <Input id="filter-from" type="date" value={draft.dateFrom} onChange={(event) => set("dateFrom", event.target.value)} className="h-11" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="filter-to">To date</Label>
              <Input id="filter-to" type="date" value={draft.dateTo} min={draft.dateFrom || undefined} onChange={(event) => set("dateTo", event.target.value)} className="h-11" />
            </div>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Sort by</legend>
            <div className="flex flex-wrap gap-2">
              {SORTS.map((sort) => <Chip key={sort.value} selected={draft.sort === sort.value} onClick={() => set("sort", sort.value)}>{sort.label}</Chip>)}
            </div>
          </fieldset>
        </div>

        <div className="border-t border-border bg-card px-5 py-4">
          <Button type="button" className="h-12 w-full" disabled={priceInvalid} onClick={() => { onApply(draft); onOpenChange(false); }}>{matchLabel}</Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
