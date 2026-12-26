import { fitsCounter } from "./boothFurniture";
import { parseSizeMetres, planToScene, TYPICAL_STALL_METRES, type HallScene } from "./planToScene";

/** Free floor around the stall, so each side of it is open to walk up to. */
const AROUND = 1.2;

/** One stall on its own, its front towards the viewer, from what is written about it: size, type and open sides. */
export function oneStallScene(stall: { stallType?: string | null; size?: string | null; features?: string[] }): HallScene {
  const [short, long] = parseSizeMetres(stall.size) ?? [TYPICAL_STALL_METRES, TYPICAL_STALL_METRES];
  return planToScene({
    canvasWidth: long + AROUND * 2,
    canvasHeight: short + AROUND * 2,
    scaleMetresPerUnit: 1,
    objects: [{ id: "stall", stallId: "stall", x: AROUND, y: AROUND, width: long, height: short, rotation: 0, stall }],
  });
}

/** What a stall has room for in a booth design. */
export function stallFits(stall: Parameters<typeof oneStallScene>[0]) {
  const booth = oneStallScene(stall).booths[0];
  return { hasWalls: booth.walls.length > 0, counterFits: fitsCounter(booth) };
}
