import { describe, expect, it } from "vitest";
import { boothFurniture, fitsCounter } from "./boothFurniture";
import { oneStallScene } from "./oneStallPlan";
import { BOOTH_HEIGHT, FASCIA_HEIGHT, planToScene } from "./planToScene";

const all = { counter: "front", screen: true, banner: "left" } as const;
const stall = (size: string, stallType = "standard") => oneStallScene({ size, stallType }).booths[0];

describe("boothFurniture", () => {
  it("one stall on its own shows its front, and its long side", () => {
    const booth = stall("3 x 6 m");
    expect(booth.openSides).toEqual(["s"]);
    expect([booth.width, booth.depth]).toEqual([6, 3]);
    expect(stall("3x3", "corner").openSides).toHaveLength(2);
    expect(stall("nonsense").width).toBe(3);
  });

  it("everything stands inside the stall, under its name board, and nothing in the way of the banner", () => {
    for (const booth of [stall("3x3"), stall("2x2"), stall("3x9"), stall("6x6", "island"), stall("3x3", "corner")]) {
      for (const banner of ["left", "right"] as const) {
        const { boxes, panels } = boothFurniture(booth, { ...all, banner });
        for (const box of boxes) {
          expect(Math.abs(box.x - booth.x) + box.width / 2).toBeLessThanOrEqual(booth.width / 2);
          expect(Math.abs(box.z - booth.z) + box.depth / 2).toBeLessThanOrEqual(booth.depth / 2);
          expect(box.y + box.height / 2).toBeLessThan(BOOTH_HEIGHT - FASCIA_HEIGHT);
        }
        expect(panels.map((p) => p.part)).toEqual(["screen", "banner"]);
        const [counter, stand] = [boxes.find((b) => b.part === "counter")!, boxes.find((b) => b.part === "banner")!];
        expect(Math.abs(counter.x - stand.x)).toBeGreaterThanOrEqual((counter.width + stand.width) / 2);
      }
    }
  });

  it("left is a visitor's left, whichever way the stall faces", () => {
    // Two rows back to back: the lower one faces down the plan, the upper one up.
    const object = (id: string, y: number) => ({ id, stallId: id, x: 5, y, width: 3, height: 3, rotation: 0, stall: { stallType: "standard" } });
    const scene = planToScene({ canvasWidth: 13, canvasHeight: 16, scaleMetresPerUnit: 1, objects: [object("up", 5), object("down", 8)] });
    const bannerX = (i: number) => boothFurniture(scene.booths[i], { banner: "left" }).panels[0].x - scene.booths[i].x;
    expect(scene.booths.map((b) => b.openSides[0])).toEqual(["n", "s"]);
    expect(bannerX(1)).toBeLessThan(0);
    expect(bannerX(0)).toBeGreaterThan(0);
  });

  it("puts the counter at the back where a stall without a design has it, and none in a tiny stall", () => {
    const booth = stall("3x4");
    const [counter] = boothFurniture(booth, { counter: "back" }).boxes;
    expect(counter.x).toBeCloseTo(booth.counter!.x);
    expect(counter.z).toBeCloseTo(booth.counter!.z);
    expect(counter.width).toBeCloseTo(booth.counter!.width);
    const tiny = stall("1.5x2");
    expect(fitsCounter(tiny)).toBe(false);
    expect(boothFurniture(tiny, all).boxes.some((b) => b.part === "counter")).toBe(false);
  });

  it("an island's screen stands on a post, others hang on the wall", () => {
    expect(boothFurniture(stall("6x6", "island"), { screen: true }).boxes.map((b) => b.part)).toEqual(["screen", "stand"]);
    expect(boothFurniture(stall("3x3"), { screen: true }).boxes.map((b) => b.part)).toEqual(["screen"]);
    expect(boothFurniture(stall("3x3"), {})).toEqual({ boxes: [], panels: [] });
  });
});
