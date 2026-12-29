import { describe, expect, it } from "vitest";
import { addLookingFor } from "./lookingFor";

describe("addLookingFor", () => {
  it("splits on commas, tidies spaces and skips repeats", () => {
    expect(addLookingFor(["Labels"], " packing   machines, labels ,, LED ")).toEqual({ list: ["Labels", "packing machines", "LED"] });
    expect(addLookingFor([], "  ")).toEqual({ list: [] });
  });
  it("keeps the list as it was when one is too long or there are too many", () => {
    expect(addLookingFor(["a"], "x".repeat(41))).toEqual({ list: ["a"], error: "Keep each one under 41 letters. Put a comma between two things." });
    const full = Array.from({ length: 10 }, (_, i) => `item ${i}`);
    expect(addLookingFor(full, "one more").error).toMatch(/up to 10/);
    expect(addLookingFor(full, "item 3")).toEqual({ list: full });
  });
});
