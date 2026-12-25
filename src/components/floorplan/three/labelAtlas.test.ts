import { describe, expect, it } from "vitest";
import { atlasCount, atlasHeight, cellAt, CELL_H, CELLS_PER_ATLAS, COLS } from "./labelAtlas";
import { flatten, parseCssColour } from "./themeColours";

describe("label atlas layout", () => {
  it("packs cells row by row into power-of-two atlases", () => {
    expect(atlasHeight(1, 0)).toBe(CELL_H);
    expect(atlasHeight(COLS + 1, 0)).toBe(CELL_H * 2);
    expect(atlasHeight(COLS * 3, 0)).toBe(CELL_H * 4);
    const second = cellAt(COLS, COLS * 2);
    expect(second).toMatchObject({ atlas: 0, col: 0, row: 1 });
  });

  it("starts a new atlas when one is full", () => {
    expect(atlasCount(CELLS_PER_ATLAS)).toBe(1);
    expect(atlasCount(CELLS_PER_ATLAS + 1)).toBe(2);
    expect(cellAt(CELLS_PER_ATLAS, CELLS_PER_ATLAS + 1)).toMatchObject({ atlas: 1, col: 0, row: 0 });
  });

  it("keeps texture coordinates inside the cell, v pointing up", () => {
    const cell = cellAt(0, 1);
    expect(cell.u0).toBeGreaterThan(0);
    expect(cell.u1).toBeLessThanOrEqual(1 / COLS);
    expect(cell.v1).toBeLessThan(1);
    expect(cell.v0).toBeGreaterThanOrEqual(0);
    expect(cell.v1).toBeGreaterThan(cell.v0);
  });
});

describe("theme colours", () => {
  it("parses the colour forms browsers return", () => {
    expect(parseCssColour("rgb(255, 0, 0)")).toEqual({ rgb: [1, 0, 0], alpha: 1 });
    expect(parseCssColour("rgba(0, 0, 255, 0.5)")).toEqual({ rgb: [0, 0, 1], alpha: 0.5 });
    expect(parseCssColour("rgb(0 255 0 / 25%)")).toEqual({ rgb: [0, 1, 0], alpha: 0.25 });
    expect(parseCssColour("transparent")).toBeNull();
  });

  it("lays a translucent colour over its surface", () => {
    expect(flatten({ rgb: [0, 0, 0], alpha: 0.5 }, [1, 1, 1])).toEqual([0.5, 0.5, 0.5]);
  });
});
