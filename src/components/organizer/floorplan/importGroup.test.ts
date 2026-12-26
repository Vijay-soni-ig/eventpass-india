import { describe, expect, it } from "vitest";
import { numberInOrder } from "./importGroup";

describe("numbering a group of stalls in order", () => {
  it("counts up from the first code and keeps its leading zeros", () => {
    expect(numberInOrder("A-101", 3)).toEqual(["A-101", "A-102", "A-103"]);
    expect(numberInOrder(" B08 ", 3)).toEqual(["B08", "B09", "B10"]);
    expect(numberInOrder("99", 2)).toEqual(["99", "100"]);
    expect(numberInOrder("H2-S009", 2)).toEqual(["H2-S009", "H2-S010"]);
  });

  it("needs a number at the end and codes that fit", () => {
    expect(numberInOrder("A-", 3)).toBeNull();
    expect(numberInOrder("", 3)).toBeNull();
    expect(numberInOrder(`${"x".repeat(39)}9`, 2)).toBeNull();
  });
});
