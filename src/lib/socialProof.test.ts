import { describe, expect, it } from "vitest";
import { savedCountLabel } from "./socialProof";

describe("savedCountLabel", () => {
  it("hides small or missing counts", () => {
    expect(savedCountLabel(undefined)).toBeNull();
    expect(savedCountLabel(0)).toBeNull();
    expect(savedCountLabel(2)).toBeNull();
  });
  it("shows the count from 3", () => {
    expect(savedCountLabel(3)).toBe("3 saved");
    expect(savedCountLabel(999)).toBe("999 saved");
  });
  it("abbreviates thousands", () => {
    expect(savedCountLabel(1000)).toBe("1k saved");
    expect(savedCountLabel(1250)).toBe("1.2k saved");
  });
});
