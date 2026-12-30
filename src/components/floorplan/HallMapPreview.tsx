import { Map as MapIcon } from "lucide-react";
import { SavedCopyNote } from "@/components/floorplan/SavedCopyNote";
import { useSavedHallMap } from "@/hooks/useSavedHallMap";
import type { PublicFloorPlan } from "@/hooks/usePublicExhibitions";

const taken = (plan: PublicFloorPlan) => plan.objects.filter((object) => object.stall.exhibitor).length;

/**
 * The hall as a small drawing beside the exhibitor list, with one button that opens the real map. The map is kept on the
 * device from here already, so it also opens without internet for somebody who never opened it before.
 */
export function HallMapPreview({ floorPlans, eventId, exhibitionId, onOpen }: { floorPlans: PublicFloorPlan[]; eventId: string; exhibitionId: string; onOpen: () => void }) {
  const { from } = useSavedHallMap(eventId, exhibitionId, floorPlans);
  const plan = floorPlans.reduce((best, one) => (taken(one) > taken(best) ? one : best), floorPlans[0]);
  if (!plan) return null;
  // Only the part with stalls, so they are as large as they can be: the corners of every stall's turning circle.
  const boxes = plan.objects.map((object) => {
    const [x, y, width, height] = [object.x, object.y, object.width, object.height].map(Number);
    return { object, x, y, width, height, cx: x + width / 2, cy: y + height / 2, reach: Number(object.rotation) % 90 === 0 ? Math.max(width, height) / 2 : Math.hypot(width, height) / 2 };
  });
  const left = Math.min(...boxes.map((box) => box.cx - box.reach));
  const top = Math.min(...boxes.map((box) => box.cy - box.reach));
  const right = Math.max(...boxes.map((box) => box.cx + box.reach));
  const bottom = Math.max(...boxes.map((box) => box.cy + box.reach));
  return (
    <div className="space-y-2">
      <button type="button" onClick={onOpen} className="group block w-full overflow-hidden rounded-xl border bg-muted/30 text-left transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <svg viewBox={`${left} ${top} ${right - left} ${bottom - top}`} className="block overflow-visible h-36 w-full p-3 md:h-60" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
          {boxes.map(({ object, x, y, width, height, cx, cy }) => (
            <rect key={object.id} x={x} y={y} width={width} height={height} rx={4} strokeWidth={2} vectorEffect="non-scaling-stroke" transform={`rotate(${Number(object.rotation)} ${cx} ${cy})`} className={object.stall.exhibitor ? "fill-primary/25 stroke-primary/60" : "fill-card stroke-border"} />
          ))}
        </svg>
        <span className="flex min-h-11 items-center justify-center gap-2 border-t bg-card px-3 py-2 text-sm font-medium group-hover:text-primary">
          <MapIcon className="h-4 w-4" aria-hidden="true" />Open the hall map{floorPlans.length > 1 && ` (${floorPlans.length} halls)`}
        </span>
      </button>
      <SavedCopyNote from={from} what="map" hint="Search, directions and your route still work." />
    </div>
  );
}
