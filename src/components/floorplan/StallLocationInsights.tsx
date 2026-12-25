import { useMemo } from "react";
import { Progress } from "@/components/ui/progress";
import type { PublicFloorPlan } from "@/hooks/usePublicExhibitions";
import { planToScene } from "@/components/floorplan/three/planToScene";
import { computeHallInsights, WALK_METRES_PER_MINUTE, type HallInsights, type StallInsight } from "@/components/floorplan/walk/stallInsights";

const BAND_LABEL: Record<StallInsight["band"], string> = { high: "High", good: "Good", average: "Average", quiet: "Quiet" };

/** The hall's walk analysis, worked out once per plan, when a stall's details are first opened. */
function useHallInsights(floorPlan: PublicFloorPlan): { insights: HallInsights; measured: boolean } | null {
  return useMemo(() => {
    if (floorPlan.objects.length === 0) return null;
    const scene = planToScene(floorPlan);
    return { insights: computeHallInsights(scene), measured: scene.measured };
  }, [floorPlan]);
}

function walkLabel(metres: number): string {
  const rounded = metres < 100 ? Math.max(5, Math.round(metres / 5) * 5) : Math.round(metres / 10) * 10;
  const minutes = Math.max(1, Math.round(metres / WALK_METRES_PER_MINUTE));
  return `${rounded} m · about ${minutes} min`;
}

/**
 * Where a stall sits in the hall: how much passing traffic the layout sends past it compared with the other
 * stalls, how far it is to the entrance and the places everyone goes, and who is next to it.
 */
export function StallLocationInsights({ floorPlan, stallId }: { floorPlan: PublicFloorPlan; stallId: string }) {
  const hall = useHallInsights(floorPlan);
  const index = floorPlan.objects.findIndex((o) => o.stallId === stallId);
  if (!hall || index < 0) return null;
  const insight = hall.insights.stalls[index];
  if (!insight) return null;

  const distances = [
    { label: "Entrance", metres: insight.toEntrance },
    { label: "Stage", metres: insight.toStage },
    { label: "Food court", metres: insight.toFood },
    { label: "Restrooms", metres: insight.toRestroom },
  ].filter((d): d is { label: string; metres: number } => d.metres !== null);
  const neighbours = insight.neighbours
    .map((i) => floorPlan.objects[i]?.stall)
    .filter(Boolean)
    .map((stall) => (stall.exhibitor?.name ? stall.exhibitor.name : `${stall.code ?? "Stall"}${stall.status === "available" ? " · available" : ""}`));

  return (
    <section aria-labelledby={`stall-location-${stallId}`} className="mt-3 space-y-2 border-t border-border pt-3">
      <h5 id={`stall-location-${stallId}`} className="text-sm font-semibold">
        Location
      </h5>
      <div className="space-y-1">
        <dl className="text-sm">
          <div className="flex justify-between gap-2">
            <dt className="text-muted-foreground">Passing visitors</dt>
            <dd className={insight.band === "high" ? "text-success-ink" : undefined}>{BAND_LABEL[insight.band]}</dd>
          </div>
        </dl>
        <Progress value={insight.percentile} aria-label="Passing visitors compared with the other stalls in this hall" />
        <p className="text-xs text-muted-foreground">More passing visitors than {insight.percentile}% of stalls in this hall.</p>
      </div>
      {distances.length > 0 && (
        <dl className="space-y-1 text-sm">
          {distances.map((d) => (
            <div key={d.label} className="flex justify-between gap-2">
              <dt className="text-muted-foreground">{d.label}</dt>
              <dd>{walkLabel(d.metres)}</dd>
            </div>
          ))}
        </dl>
      )}
      {neighbours.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs text-muted-foreground">Next to</p>
          <ul className="flex flex-wrap gap-1" aria-label="Next to">
            {neighbours.slice(0, 6).map((name, i) => (
              <li key={`${name}-${i}`} className="rounded-full border border-border bg-muted px-2 py-0.5 text-xs text-foreground">
                {name}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Estimated from the floor plan: how the aisles lead visitors from the entrance past each stall.
        {hall.insights.assumedEntrance && " The plan marks no entrance, so the front of the hall is assumed."}
        {!hall.measured && " Distances are approximate because the plan has no measured scale."}
      </p>
    </section>
  );
}
