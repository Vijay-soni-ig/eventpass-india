/**
 * How steeply the overview looks down. A picture taller than wide (a phone) has height to spare, so it looks from
 * higher up: the hall fills more of it, and less of each stall's floor hides behind walls.
 */
const WIDE_ELEVATION = (54 * Math.PI) / 180;
const TALL_ELEVATION = (64 * Math.PI) / 180;
const elevationFor = (aspect: number) => TALL_ELEVATION + (WIDE_ELEVATION - TALL_ELEVATION) * Math.min(1, Math.max(0, (aspect - 0.7) / 0.8));
/** The share of the picture the hall may take, so nothing touches its edge. */
const FILL = 0.94;

export interface HallFrame {
  distance: number;
  /** The floor point looked at lies this far (metres) towards the viewer from the middle of the hall. */
  targetZ: number;
  position: { x: number; y: number; z: number };
}

/**
 * Where the camera stands to show a whole hall (metres), as large as fits and in the middle of the picture. Near things
 * look larger than far ones, so looking at the middle of the floor would cut off the front corners and leave the top empty.
 */
export function frameHall(hall: { width: number; depth: number; height: number }, camera: { fov: number; aspect: number }): HallFrame {
  const tanV = Math.tan(((camera.fov / 2) * Math.PI) / 180) * FILL;
  const tanH = tanV * Math.max(camera.aspect, 0.3);
  const elevation = elevationFor(camera.aspect);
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
