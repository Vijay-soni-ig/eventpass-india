import { describe, expect, it } from "vitest";
import { DrawSharpness } from "./drawSharpness";

const run = (sharpness: DrawSharpness, frames: number, ms: number, from = 0) => {
  let ratio = 0;
  for (let i = 0; i < frames; i += 1) ratio = sharpness.frame(from + i * ms);
  return ratio;
};

describe("DrawSharpness", () => {
  it("stays sharp on a device that keeps up", () => {
    expect(run(new DrawSharpness(2), 200, 16)).toBe(2);
  });

  it("gets softer on a slow device, but never too soft to read, and remembers it for the next movement", () => {
    const sharpness = new DrawSharpness(2);
    expect(run(sharpness, 8, 90)).toBeCloseTo(1.4);
    // Not yet: a softer picture may be enough.
    expect(sharpness.strained).toBe(false);
    expect(run(sharpness, 100, 90, 1000)).toBe(0.75);
    sharpness.rest();
    expect(sharpness.frame(99_999)).toBe(0.75);
    expect(sharpness.still).toBe(2);
    expect(sharpness.strained).toBe(true);
  });

  it("does not take one hiccup or a pause for a slow device", () => {
    const sharpness = new DrawSharpness(2);
    [0, 16, 32, 332, 348, 364, 380, 5380, 5396, 5412, 5428, 5444, 5460].forEach((t) => sharpness.frame(t));
    expect(sharpness.moving).toBe(2);
  });

  it("never draws sharper than the screen", () => {
    expect(run(new DrawSharpness(0.5), 50, 90)).toBe(0.5);
  });
});
