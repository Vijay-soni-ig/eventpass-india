import type { HallScene } from "./planToScene";

/**
 * How steeply the overview may look down, in degrees. The steepness that shows the hall largest is taken: a wide hall on
 * a tall phone is seen from higher up, a deep one on a wide screen from lower. Never below 51, from where walls would
 * hide the stall numbers, and never so high that the hall looks flat.
 */
const ELEVATIONS = [51, 54, 57, 60, 63, 66];
/** The share of the picture the hall may take, so nothing touches its edge. */
const FILL = 0.94;

export interface HallFrame {
  distance: number;
  /** The floor point looked at lies this far (metres) towards the viewer from the middle of the hall. */
  targetZ: number;
  position: { x: number; y: number; z: number };
}

/** The part of the floor that has anything on it, with a little room around it: empty floor at the edge of a plan need not be shown. */
export function usedFloor(scene: Pick<HallScene, "width" | "depth" | "booths" | "elements">, room = 1.5) {
  const all = [...scene.booths, ...scene.elements];
  const [halfW, halfD] = [scene.width / 2 + 1, scene.depth / 2 + 1];
  if (all.length === 0) return { x: 0, z: 0, width: halfW * 2, depth: halfD * 2 };
  let [minX, maxX, minZ, maxZ] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const { x, z, width, depth, rotationY } of all) {
    const [c, s] = [Math.abs(Math.cos(rotationY)), Math.abs(Math.sin(rotationY))];
    const [reachX, reachZ] = [(width * c + depth * s) / 2 + room, (width * s + depth * c) / 2 + room];
    [minX, maxX, minZ, maxZ] = [Math.min(minX, x - reachX), Math.max(maxX, x + reachX), Math.min(minZ, z - reachZ), Math.max(maxZ, z + reachZ)];
  }
  [minX, maxX, minZ, maxZ] = [Math.max(minX, -halfW), Math.min(maxX, halfW), Math.max(minZ, -halfD), Math.min(maxZ, halfD)];
  return { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2, width: Math.max(1, maxX - minX), depth: Math.max(1, maxZ - minZ) };
}

/**
 * Where the camera stands to show a whole hall (metres), as large as fits and in the middle of the picture. Near things
 * look larger than far ones, so looking at the middle of the floor would cut off the front corners and leave the top empty.
 */
export function frameHall(hall: { width: number; depth: number; height: number }, camera: { fov: number; aspect: number }): HallFrame {
  const frames = ELEVATIONS.map((degrees) => frameFrom((degrees * Math.PI) / 180, hall, camera));
  // Clearly nearer, or the lower view: it shows more of what stands in the hall.
  return frames.reduce((best, one) => (one.distance < best.distance * 0.985 ? one : best));
}

function frameFrom(elevation: number, hall: { width: number; depth: number; height: number }, camera: { fov: number; aspect: number }): HallFrame {
  const tanV = Math.tan(((camera.fov / 2) * Math.PI) / 180) * FILL;
  const tanH = tanV * Math.max(camera.aspect, 0.3);
  const sin = Math.sin(elevation);
  const cos = Math.cos(elevation);
  const corners = [0, hall.height].flatMap((y) => [-hall.depth / 2, hall.depth / 2].map((z) => ({ y, z })));
  let targetZ = 0;
  let distance = 0;
  // Each round moves the hall to the middle, which changes how close the camera can stand; a few rounds settle it.
  for (let round = 0; round < 30; round += 1) {
    // For each corner: how far it reaches up the picture, and how much closer to the camera it is than the target.
    const seen = corners.map(({ y, z }) => ({ up: y * cos - (z - targetZ) * sin, nearer: y * sin + (z - targetZ) * cos }));
    distance = Math.max(...seen.map(({ up, nearer }) => nearer + Math.max(hall.width / 2 / tanH, Math.abs(up) / tanV)));
    const heights = seen.map(({ up, nearer }) => up / (distance - nearer));
    const middle = (Math.max(...heights) + Math.min(...heights)) / 2;
    targetZ -= (middle * distance) / sin / 2;
  }
  return { distance, targetZ, position: { x: 0, y: distance * sin, z: targetZ + distance * cos } };
}
