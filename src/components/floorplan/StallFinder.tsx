import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, MapPin, Minus, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { PublicFloorPlan } from "@/hooks/usePublicExhibitions";
import { STALL_FEATURES, STALL_FEATURE_LABELS } from "@/lib/stallFeatures";
import { ALL_SIZES, areaLabelFor, distinctSizes, featuresInUse, formatPrice, sizeKey, stallSummary, toggleFeature } from "@/components/floorplan/floorPlanView";
import { hallNameOf } from "@/components/floorplan/hallPlaces";
import { hallAnalysisFor } from "@/components/floorplan/walk/hallInsightsClient";
import { DEFAULT_WISH, MAX_PRIORITIES, PRIORITY_LABELS, findStalls, finderCandidates, offeredPriorities, whyNothingFits, type FinderPriority, type FinderWish, type HallFacts } from "@/components/floorplan/rankStalls";

/**
 * The walk analysis of every hall, by plan id; null for a hall it could not be worked out for. Null until all are known.
 * While a refreshed plan is worked out again, the last answer stands in.
 */
function useHallFacts(plans: PublicFloorPlan[], wanted: boolean): Map<string, HallFacts | null> | null {
  const [state, setState] = useState<Map<string, HallFacts | null> | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    void Promise.all(
      plans.map((plan) =>
        hallAnalysisFor(plan, { plan }).then(
          ({ insights, measured }) => {
            const stalls = new Map(plan.objects.flatMap((object, i) => (insights.stalls[i] ? [[object.stall.id, insights.stalls[i]] as const] : [])));
            return [plan.id, { stalls, assumedEntrance: insights.assumedEntrance, measured }] as const;
          },
          () => [plan.id, null] as const
        )
      )
    ).then((entries) => live && setState(new Map(entries)));
    return () => {
      live = false;
    };
  }, [plans, wanted]);
  return state;
}

/**
 * "Find my best stall": budget, size and what matters in, the best three free stalls of all halls out, each with its
 * reasons. Works from the plan and the prices alone, so it is a suggestion and says what a stall does less well.
 */
export function StallFinder({ floorPlans, onShow }: { floorPlans: PublicFloorPlan[]; onShow: (stallId: string, byKeyboard: boolean) => void }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  // The button pressed goes away when the panel opens or closes; the keyboard moves on to what took its place.
  const startRef = useRef<HTMLElement | null>(null);
  const toggled = useRef(false);
  const toggle = (next: boolean) => {
    toggled.current = true;
    setOpen(next);
  };
  useEffect(() => {
    if (toggled.current) startRef.current?.focus({ preventScroll: true });
  }, [open]);
  const [wish, setWish] = useState<FinderWish>(DEFAULT_WISH);
  const facts = useHallFacts(floorPlans, open);
  const free = useMemo(() => floorPlans.flatMap((plan) => plan.objects.map((o) => o.stall)).filter((stall) => stall.status === "available"), [floorPlans]);
  const candidates = useMemo(() => (facts ? floorPlans.flatMap((plan) => finderCandidates(plan, facts.get(plan.id) ?? null)) : []), [floorPlans, facts]);
  const offered = useMemo(() => offeredPriorities(candidates), [candidates]);
  const asked = useMemo(() => ({ ...wish, priorities: wish.priorities.filter((priority) => offered.includes(priority)) }), [wish, offered]);
  const picks = useMemo(() => findStalls(candidates, asked), [candidates, asked]);
  if (free.length === 0 && !open) return null;

  // What was chosen stays on the list when the last free stall with it is taken, so that it can be changed.
  const sizes = distinctSizes(free);
  const chosenSize = wish.size === ALL_SIZES ? ALL_SIZES : sizes.find((size) => sizeKey(size) === sizeKey(wish.size)) ?? wish.size;
  if (chosenSize !== ALL_SIZES && !sizes.includes(chosenSize)) sizes.push(chosenSize);
  const inUse = featuresInUse(free);
  const facilities = STALL_FEATURES.filter((feature) => (inUse.includes(feature) && feature !== "two_sides_open" && feature !== "near_entrance") || wish.features.includes(feature));
  const byPosition = asked.priorities.some((priority) => priority !== "price" && priority !== "corner");
  const known = Array.from(facts?.values() ?? []).filter((hall) => hall !== null);
  const togglePriority = (priority: FinderPriority) =>
    setWish((current) => ({ ...current, priorities: asked.priorities.includes(priority) ? asked.priorities.filter((p) => p !== priority) : [...asked.priorities, priority] }));
  const full = asked.priorities.length >= MAX_PRIORITIES;

  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button ref={(el) => void (startRef.current = el)} type="button" variant="outline" className="gap-2" aria-expanded={false} onClick={() => toggle(true)}>
          <Sparkles className="h-4 w-4" aria-hidden="true" />
          Find my best stall
        </Button>
        <p className="text-sm text-muted-foreground">Say your budget and what matters, and see the three stalls that fit best.</p>
      </div>
    );
  }

  return (
    <section aria-labelledby={`${id}-title`} className="space-y-4 rounded-xl border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 ref={(el) => void (startRef.current = el)} tabIndex={-1} id={`${id}-title`} className="font-semibold text-foreground focus:outline-none">Find my best stall</h3>
          <p className="text-sm text-muted-foreground">Estimated from the floor plan and prices{floorPlans.length > 1 ? ", across all halls" : ""}.</p>
        </div>
        <Button type="button" size="icon" variant="ghost" className="-mr-2 -mt-2 shrink-0" aria-label="Close the stall finder" onClick={() => toggle(false)}>
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>

      <div className="flex flex-wrap items-end gap-4">
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-budget`}>Budget (₹)</Label>
          <Input
            id={`${id}-budget`}
            type="number"
            inputMode="numeric"
            min={0}
            step={500}
            placeholder="Any"
            className="w-36 md:h-10"
            value={wish.maxPrice ?? ""}
            onChange={(e) => {
              const text = e.target.value.trim();
              const number = Number(text);
              setWish((current) => ({ ...current, maxPrice: text === "" || !Number.isFinite(number) || number < 0 ? null : number }));
            }}
          />
        </div>
        {(sizes.length > 1 || chosenSize !== ALL_SIZES) && (
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-size`}>Size</Label>
            <Select value={chosenSize} onValueChange={(size) => setWish((current) => ({ ...current, size }))}>
              <SelectTrigger id={`${id}-size`} className="h-11 w-36 md:h-10">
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
        {facilities.length > 0 && (
          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium">Facilities <span className="font-normal text-muted-foreground">(must have)</span></legend>
            <div className="flex flex-wrap gap-2">
              {facilities.map((feature) => (
                <Button key={feature} type="button" size="sm" className="h-11 md:h-10" variant={wish.features.includes(feature) ? "secondary" : "outline"} aria-pressed={wish.features.includes(feature)} onClick={() => setWish((current) => ({ ...current, features: toggleFeature(current.features, feature) }))}>
                  {STALL_FEATURE_LABELS[feature]}
                </Button>
              ))}
            </div>
          </fieldset>
        )}
      </div>

      {!facts ? (
        <p role="status" className="text-sm text-muted-foreground">Looking at the stalls...</p>
      ) : (
        <>
          {offered.length > 0 && (
            <fieldset className="space-y-1.5">
              <legend className="text-sm font-medium">What matters most <span className="font-normal text-muted-foreground">(up to {MAX_PRIORITIES})</span></legend>
              <div className="flex flex-wrap gap-2">
                {offered.map((priority) => {
                  const chosen = asked.priorities.includes(priority);
                  return (
                    <Button key={priority} type="button" size="sm" className="h-11 md:h-8" variant={chosen ? "secondary" : "outline"} aria-pressed={chosen} disabled={!chosen && full} onClick={() => togglePriority(priority)}>
                      {chosen && <Check className="mr-1 h-3.5 w-3.5" aria-hidden="true" />}
                      {PRIORITY_LABELS[priority]}
                    </Button>
                  );
                })}
              </div>
            </fieldset>
          )}

          <p role="status" className={picks.length > 0 ? "sr-only" : "rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground"}>
            {picks.length > 0 ? `Best: ${picks.map((pick) => `stall ${pick.stall.code ?? pick.stall.id.slice(0, 6)}`).join(", ")}` : whyNothingFits(candidates, asked)}
          </p>
          {picks.length > 0 && asked.priorities.length === 0 && <p className="text-sm text-muted-foreground">The lowest prices first.{offered.length > 0 && " Choose what matters to you for a better match."}</p>}
          {picks.length > 0 && (
            <ol className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3" aria-label="Best stalls for you">
              {picks.map((pick, i) => {
                const name = `Stall ${pick.stall.code ?? pick.stall.id.slice(0, 6)}`;
                return (
                  <li key={pick.stall.id} className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3">
                    <div className="flex items-start justify-between gap-2">
                      <p className="flex min-w-0 items-center gap-2 font-semibold text-foreground">
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs text-on-brand" aria-hidden="true">{i + 1}</span>
                        <span className="min-w-0 break-words">{name}</span>
                      </p>
                      <p className="shrink-0 font-bold tabular-nums text-primary">{formatPrice(pick.stall.price)}</p>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {[floorPlans.length > 1 && hallNameOf(pick.plan), stallSummary(pick.stall, areaLabelFor(pick.plan, pick.stall.id))].filter(Boolean).join(" · ")}
                    </p>
                    <ul className="space-y-1 text-sm">
                      {pick.reasons.map((reason) => (
                        <li key={reason} className="flex gap-2">
                          <Check className="mt-0.5 h-4 w-4 shrink-0 text-success-ink" aria-hidden="true" />
                          {reason}
                        </li>
                      ))}
                      {pick.drawbacks.map((drawback) => (
                        <li key={drawback} className="flex gap-2 text-muted-foreground">
                          <Minus className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                          {drawback}
                        </li>
                      ))}
                    </ul>
                    <Button type="button" size="sm" variant="outline" className="mt-auto h-11 w-full gap-2 md:h-9" aria-label={`Show ${name} on the map`} onClick={(e) => onShow(pick.stall.id, e.detail === 0)}>
                      <MapPin className="h-4 w-4" aria-hidden="true" />
                      Show on map
                    </Button>
                  </li>
                );
              })}
            </ol>
          )}
          {picks.length > 0 && byPosition && known.some((hall) => hall.assumedEntrance || !hall.measured) && (
            <p className="text-xs text-muted-foreground">
              {[
                known.some((hall) => hall.assumedEntrance) && "Where a plan marks no entrance, the front of the hall is assumed.",
                known.some((hall) => !hall.measured) && "Distances are approximate where a plan has no measured scale.",
              ].filter(Boolean).join(" ")}
            </p>
          )}
        </>
      )}
    </section>
  );
}
