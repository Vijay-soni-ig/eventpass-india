import { describe, expect, it } from "vitest";
import { figure, POSES } from "./figures";

describe("drawn people", () => {
  for (const pose of POSES) {
    for (const long of [false, true]) {
      it(`${pose}${long ? ", long hair" : ""}: stand on the floor, are as tall as people, and have every colour`, () => {
        for (const fine of [true, false]) {
          const body = figure(pose, long, fine);
          body.computeBoundingBox();
          const { min, max } = body.boundingBox!;
          expect(min.y).toBeGreaterThan(-0.03);
          expect(min.y).toBeLessThan(0.05);
          expect(max.y).toBeGreaterThan(pose === "sit" ? 1.3 : 1.68);
          expect(max.y).toBeLessThan(pose === "sit" ? 1.5 : 1.82);
          expect(new Set(body.attributes.part.array)).toEqual(new Set([0, 1, 2, 3]));
          expect(Array.from(body.attributes.position.array).every(Number.isFinite)).toBe(true);
          // Hundreds of them have to be drawn on a phone.
          expect(body.getIndex()!.count / 3).toBeLessThan(fine ? 1700 : 700);
        }
      });
    }
  }
});
