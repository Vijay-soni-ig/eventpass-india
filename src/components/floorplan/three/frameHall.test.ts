import { describe, expect, it } from "vitest";
import { PerspectiveCamera, Vector3 } from "three";
import { frameHall, usedFloor } from "./frameHall";
import { planToScene } from "./planToScene";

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

describe("usedFloor", () => {
  const plan = (objects: Array<[number, number]>) => planToScene({ canvasWidth: 100, canvasHeight: 60, scaleMetresPerUnit: 1, objects: objects.map(([x, y], i) => ({ id: String(i), stallId: String(i), x, y, width: 4, height: 4, rotation: 0, stall: {} })) });

  it("is where the stalls are, so that empty floor does not make them small", () => {
    const floor = usedFloor(plan([[10, 10], [30, 20]]));
    expect(floor.width).toBeCloseTo(27);
    expect(floor.depth).toBeCloseTo(17);
    expect([floor.x, floor.z]).toEqual([-28, -13]);
  });

  it("never reaches past the hall, and is all of it while the plan is empty", () => {
    expect(usedFloor(plan([[0, 0], [96, 56]]))).toMatchObject({ width: 102, depth: 62 });
    expect(usedFloor(plan([]))).toEqual({ x: 0, z: 0, width: 102, depth: 62 });
  });
});
