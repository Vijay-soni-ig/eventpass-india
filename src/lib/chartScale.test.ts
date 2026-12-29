import { describe, expect, it } from "vitest";
import { joinDays, labelEvery, scaleTicks } from "./chartScale";

describe("scaleTicks", () => {
  it("gives round numbers that reach the largest value", () => {
    expect(scaleTicks(7)).toEqual([0, 2, 4, 6, 8]);
    expect(scaleTicks(48_250)).toEqual([0, 20_000, 40_000, 60_000]);
    expect(scaleTicks(100)).toEqual([0, 50, 100]);
  });
  it("never splits a count into halves", () => {
    expect(scaleTicks(1)).toEqual([0, 1]);
    expect(scaleTicks(3)).toEqual([0, 1, 2, 3]);
  });
  it("copes with nothing to draw", () => {
    expect(scaleTicks(0)).toEqual([0, 1]);
    expect(scaleTicks(Number.NaN)).toEqual([0, 1]);
  });
});

describe("labelEvery", () => {
  it("shows all labels when they fit and skips when they do not", () => {
    expect(labelEvery(5, 500, 56)).toBe(1);
    expect(labelEvery(30, 280, 56)).toBe(6);
    expect(labelEvery(30, 10, 56)).toBe(30);
  });
});

describe("joinDays", () => {
  it("puts days in order and fills a missing day with 0", () => {
    expect(joinDays([{ date: "2026-12-02", count: 3 }], [{ date: "2026-12-01", count: 1 }, { date: "2026-12-02", count: 2 }]))
      .toEqual({ days: ["2026-12-01", "2026-12-02"], counts: [[0, 3], [1, 2]] });
  });
});
