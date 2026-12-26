import { describe, expect, it } from "vitest";
import { fitWords, MAX_PANEL_ATLAS, panelGrid, panelUv, wrapWords } from "./panelAtlas";

const measure = (text: string) => text.length * 0.5;

describe("panelAtlas", () => {
  it("never grows past its largest size, however many stalls have a screen and a banner", () => {
    expect(panelGrid(1)).toEqual({ cell: 512, cols: 1, width: 512, height: 512 });
    for (const count of [2, 5, 64, 500, 2000]) {
      const grid = panelGrid(count);
      expect(grid.width).toBeLessThanOrEqual(MAX_PANEL_ATLAS);
      expect(grid.height).toBeLessThanOrEqual(MAX_PANEL_ATLAS);
      expect(grid.cols * (grid.height / grid.cell)).toBeGreaterThanOrEqual(count);
    }
  });

  it("gives every panel its own part of the picture", () => {
    const grid = panelGrid(5);
    const cells = [0, 1, 2, 3, 4].map((i) => panelUv(i, grid));
    expect(new Set(cells.map((c) => `${c.u0}/${c.v0}`)).size).toBe(5);
    for (const c of cells) {
      expect(c.u0).toBeLessThan(c.u1);
      expect(c.v0).toBeLessThan(c.v1);
      expect(Math.min(c.u0, c.v0)).toBeGreaterThanOrEqual(0);
      expect(Math.max(c.u1, c.v1)).toBeLessThanOrEqual(1);
    }
  });

  it("wraps words and shrinks them until they fit", () => {
    expect(wrapWords("free demo at 3 pm", 5, measure)).toEqual(["free demo", "at 3 pm"]);
    const short = fitWords("Hi", 100, 100, 30, measure);
    expect(short).toEqual({ size: 30, lines: ["Hi"] });
    const long = fitWords("Free demonstration every afternoon", 60, 100, 30, measure);
    expect(long.size).toBeLessThan(30);
    expect(long.lines.every((line) => measure(line) * long.size <= 60)).toBe(true);
    expect(long.lines.length * long.size * 1.2).toBeLessThanOrEqual(100);
    expect(fitWords("x".repeat(400), 10, 10, 30, measure).lines).toHaveLength(1);
  });
});
