import { describe, expect, it } from "vitest";
import { compareStallCodes, sortByStallCode } from "./stallCodes";

describe("compareStallCodes", () => {
  it("orders numbers as numbers and padding shortest first, with no code last", () => {
    const codes = ["S-10", "S-001", "s-2", null, "S-01", "A-1", "S-1", "", "S-02"];
    expect([...codes].sort(compareStallCodes)).toEqual(["A-1", "S-1", "S-01", "S-001", "s-2", "S-02", "S-10", null, ""]);
  });
  it("sorts objects by their code without changing the input", () => {
    const input = [{ code: "B2" }, { code: "B10" }, { code: "B1" }];
    expect(sortByStallCode(input).map((s) => s.code)).toEqual(["B1", "B2", "B10"]);
    expect(input[0].code).toBe("B2");
  });
});
