import { describe, expect, it } from "vitest";
import { PerspectiveCamera, Vector3 } from "three";
import { frameHall } from "./frameHall";

/** The hall's corners as the camera sees them: -1 to 1 is inside the picture. */
function seen(hall: { width: number; depth: number; height: number }, aspect: number) {
  const camera = new PerspectiveCamera(45, aspect, 0.1, 5000);
  const frame = frameHall(hall, camera);
  camera.position.set(frame.position.x, frame.position.y, frame.position.z);
  camera.lookAt(0, 0, frame.targetZ);
  camera.updateMatrixWorld();
  const points = [-1, 1].flatMap((x) => [-1, 1].flatMap((z) => [0, hall.height].map((y) => new Vector3((x * hall.width) / 2, y, (z * hall.depth) / 2).project(camera))));
  return { x: Math.max(...points.map((p) => Math.abs(p.x))), top: Math.max(...points.map((p) => p.y)), bottom: Math.min(...points.map((p) => p.y)) };
}

describe("frameHall", () => {
  for (const [name, hall] of Object.entries({
    wide: { width: 60, depth: 40, height: 3 },
    long: { width: 25, depth: 90, height: 3 },
    small: { width: 8, depth: 8, height: 3 },
    "very wide": { width: 200, depth: 30, height: 3 },
  })) {
    for (const aspect of [0.6, 1.05, 2.4]) {
      it(`shows a whole ${name} hall in the middle of a picture ${aspect} wide`, () => {
        const { x, top, bottom } = seen(hall, aspect);
        expect(x).toBeLessThanOrEqual(0.96);
        expect(top).toBeLessThanOrEqual(0.96);
        expect(bottom).toBeGreaterThanOrEqual(-0.96);
        // In the middle, and as large as fits: one direction is filled.
        expect(Math.abs(top + bottom)).toBeLessThan(0.05);
        expect(Math.max(x, top, -bottom)).toBeGreaterThan(0.88);
      });
    }
  }
});
