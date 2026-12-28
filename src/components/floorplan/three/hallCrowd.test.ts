import { describe, expect, it } from "vitest";
import { staffIn, visitorsIn } from "./hallCrowd";
import { planToScene } from "./planToScene";

const stall = (id: string, x: number, y: number, size = 3) => ({ id, stallId: id, x, y, width: size, height: size, rotation: 0, stall: { size: `${size}x${size}` } });
const hall = () => planToScene({ canvasWidth: 40, canvasHeight: 30, scaleMetresPerUnit: 1, objects: [stall("a", 5, 5), stall("b", 8, 5), stall("c", 20, 15, 4), stall("d", 30, 5, 1.5)] });

describe("the people in the hall", () => {
  it("stand on free floor, apart from each other, and in the same places each time", () => {
    const scene = hall();
    const people = visitorsIn(scene);
    expect(people.length).toBeGreaterThan(10);
    expect(visitorsIn(hall())).toEqual(people);
    for (const person of people) {
      expect(Math.abs(person.x)).toBeLessThan(20);
      expect(Math.abs(person.z)).toBeLessThan(15);
      for (const booth of scene.booths) expect(Math.abs(person.x - booth.x) > booth.width / 2 || Math.abs(person.z - booth.z) > booth.depth / 2).toBe(true);
      for (const other of people) if (other !== person) expect(Math.hypot(other.x - person.x, other.z - person.z)).toBeGreaterThanOrEqual(0.8);
    }
  });

  it("walk, talk and look about, some of them together", () => {
    const people = visitorsIn(planToScene({ canvasWidth: 60, canvasHeight: 60, scaleMetresPerUnit: 1, objects: Array.from({ length: 30 }, (_, i) => stall(String(i), 6 + (i % 6) * 8, 6 + Math.floor(i / 6) * 9)) }));
    expect(new Set(people.map((person) => person.pose))).toEqual(new Set(["walk", "talk", "stand", "phone", "bag"]));
    const together = people.filter((person) => people.some((other) => other !== person && Math.hypot(other.x - person.x, other.z - person.z) < 1.2));
    expect(together.length).toBeGreaterThan(people.length * 0.3);
    expect(together.length).toBeLessThan(people.length);
  });

  it("work only at stalls that have an exhibitor and room to stand, two in a large one", () => {
    const scene = hall();
    expect(staffIn(scene, () => false)).toEqual([]);
    const staff = staffIn(scene, () => true);
    const at = (id: string) => {
      const booth = scene.booths.find((b) => b.stallId === id)!;
      return staff.filter((p) => Math.abs(p.x - booth.x) < booth.width / 2 && Math.abs(p.z - booth.z) < booth.depth / 2).length;
    };
    expect([at("a"), at("b"), at("c"), at("d")]).toEqual([1, 1, 2, 0]);
  });

  it("a hall without stalls or without room has nobody lost in it", () => {
    expect(() => visitorsIn(planToScene({ canvasWidth: 2, canvasHeight: 2, scaleMetresPerUnit: 1, objects: [] }))).not.toThrow();
  });
});
