import { describe, expect, it } from "vitest";
import { dominantFill, oddFills, outlineColour, type Rgb } from "./fillColour";
import type { RasterImage } from "./rasterDetect";

function paint(width: number, height: number, colourAt: (x: number, y: number) => Rgb): RasterImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = colourAt(x, y);
      const p = (y * width + x) * 4;
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = 255;
    }
  }
  return { width, height, data };
}
const square = (x: number, y: number, s: number): [number, number][] => [[x, y], [x + s, y], [x + s, y + s], [x, y + s]];

describe("dominantFill", () => {
  it("returns the box's fill and ignores dark lettering", () => {
    const image = paint(100, 100, (x, y) => (x > 40 && x < 60 && y > 45 && y < 55 ? [0, 0, 0] : [200, 220, 240]));
    const fill = dominantFill(image, square(10, 10, 80));
    expect(fill).not.toBeNull();
    expect(Math.round(fill![0])).toBe(200);
    expect(Math.round(fill![2])).toBe(240);
  });

  it("returns a dark fill when everything is dark", () => {
    const image = paint(40, 40, () => [10, 20, 60]);
    expect(dominantFill(image, square(0, 0, 40))![2]).toBeCloseTo(60, 0);
  });
});

describe("oddFills", () => {
  const grey: Rgb = [220, 220, 220];
  const green: Rgb = [180, 235, 180];
  const fills: (Rgb | null)[] = [grey, grey, grey, grey, grey, green, grey, null];

  it("flags unnumbered shapes whose fill no numbered stall has", () => {
    expect(Array.from(oddFills(fills, new Set([0, 1, 2, 3, 4]), 5))).toEqual([5]);
  });

  it("keeps a fill that two or more numbered stalls share", () => {
    const mixed: (Rgb | null)[] = [grey, grey, grey, green, green, green, grey];
    expect(oddFills(mixed, new Set([0, 1, 2, 3, 4]), 5).size).toBe(0);
  });

  it("does nothing when too few stalls were numbered", () => {
    expect(oddFills(fills, new Set([0, 1]), 5).size).toBe(0);
  });
});

describe("outlineColour", () => {
  const ring = (colour: Rgb) =>
    paint(100, 100, (x, y) => {
      const onEdge = (x >= 20 && x <= 22 && y >= 20 && y <= 80) || (x >= 78 && x <= 80 && y >= 20 && y <= 80) || (y >= 20 && y <= 22 && x >= 20 && x <= 80) || (y >= 78 && y <= 80 && x >= 20 && x <= 80);
      return onEdge ? colour : [255, 255, 255];
    });
  const box = [[21, 21], [79, 21], [79, 79], [21, 79]] as [number, number][];

  it("returns the colour of the outline, not the paper around it", () => {
    const teal = outlineColour(ring([20, 160, 180]), box)!;
    expect(Math.round(teal[0])).toBeLessThan(60);
    expect(Math.round(teal[1])).toBeGreaterThan(140);
    const black = outlineColour(ring([0, 0, 0]), box)!;
    expect(Math.max(...black)).toBeLessThan(40);
  });

  it("tells a differently outlined box from the numbered ones", () => {
    const teal: Rgb = [20, 160, 180];
    const black: Rgb = [0, 0, 0];
    const outlines: (Rgb | null)[] = [teal, teal, teal, teal, teal, black];
    expect(Array.from(oddFills(outlines, new Set([0, 1, 2, 3, 4]), 5, 55))).toEqual([5]);
  });
});
