import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { hallNameOf } from "@/components/floorplan/hallPlaces";
import type { PublicFloorPlan } from "@/hooks/usePublicExhibitions";

interface HallPlansProps {
  /** One published plan per hall, in hall order. */
  floorPlans: PublicFloorPlan[];
  /** Switches to the hall with this stall, or other place on its plan (for "find on map" and "you are here" links). */
  focusStallId?: string | null;
  /** Changes with every request, so asking for the same stall again switches back to its hall. */
  focusToken?: number;
  /** Renders the plan for the selected hall. */
  children: (plan: PublicFloorPlan) => ReactNode;
  /** The visitor's map: halls are named without their stall availability. */
  visitor?: boolean;
}

/**
 * Shows one hall's plan at a time. With a single hall there is nothing to choose,
 * so no tabs appear and the page looks exactly as it did before halls existed.
 */
export function HallPlans({ floorPlans, focusStallId, focusToken, children, visitor = false }: HallPlansProps) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  // Once per request: a later refresh of the plans must not pull the visitor back from a hall they opened since.
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!focusStallId) return;
    const request = `${focusStallId} ${focusToken ?? ""}`;
    if (handled.current === request) return;
    const plan = floorPlans.find((p) => p.objects.some((o) => o.stallId === focusStallId) || p.elements?.some((e) => e.id === focusStallId));
    if (!plan) return;
    handled.current = request;
    setSelectedKey(plan.hall?.id ?? plan.id);
  }, [focusStallId, focusToken, floorPlans]);
  if (floorPlans.length === 0) return null;

  const keyOf = (plan: PublicFloorPlan) => plan.hall?.id ?? plan.id;
  const selected = floorPlans.find((plan) => keyOf(plan) === selectedKey) ?? floorPlans[0];

  // Keyed like the halls below, so another event's hall never inherits this one's selection.
  if (floorPlans.length === 1) return <Fragment key={keyOf(selected)}>{children(selected)}</Fragment>;

  return (
    <div className="space-y-4">
      <Tabs value={keyOf(selected)} onValueChange={setSelectedKey}>
        <TabsList className="h-auto flex-wrap justify-start" aria-label="Halls">
          {floorPlans.map((plan) => {
            const available = plan.objects.filter((o) => o.stall.status === "available").length;
            return (
              <TabsTrigger key={keyOf(plan)} value={keyOf(plan)} className="gap-2">
                {hallNameOf(plan)}
                {!visitor && <span className="text-xs font-normal text-muted-foreground">{available} available</span>}
              </TabsTrigger>
            );
          })}
        </TabsList>
        {/* Keyed by hall so each starts with its own zoom, filters and selection, and keeps them when its plan is republished. */}
        <TabsContent value={keyOf(selected)} className="mt-4">
          <div key={keyOf(selected)}>{children(selected)}</div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
