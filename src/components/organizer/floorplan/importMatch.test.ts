import { describe, expect, it } from "vitest";
import { actionFor, countActions, importButtonLabel, importSummary, indexByCode, type ExistingStall } from "./importMatch";

const existing: ExistingStall[] = [
  { id: "a", code: "A1", place: "here" },
  { id: "b", code: "B1", place: "unplaced" },
  { code: "C1", place: "elsewhere", hall: "Hall B" },
  { id: "x", code: null, place: "unplaced" },
];

describe("matching a file's stalls to existing ones", () => {
  const byCode = indexByCode(existing);

  it("places an unplaced stall, leaves or moves one on this plan, and refuses one in another hall", () => {
    expect(actionFor(" b1 ", byCode, false)).toEqual({ kind: "place", stallId: "b" });
    expect(actionFor("A1", byCode, false)).toEqual({ kind: "stay", stallId: "a" });
    expect(actionFor("a1", byCode, true)).toEqual({ kind: "move", stallId: "a" });
    expect(actionFor("C1", byCode, true)).toEqual({ kind: "elsewhere", hall: "Hall B" });
    expect(actionFor("Z9", byCode, true)).toEqual({ kind: "new" });
    // A stall without a code never matches a box without one.
    expect(actionFor("", byCode, true)).toEqual({ kind: "new" });
  });

  it("prefers the stall that can be used here when two share a code", () => {
    const doubled = indexByCode([{ code: "D1", place: "elsewhere", hall: "Hall B" }, { id: "d", code: "d1", place: "unplaced" }]);
    expect(actionFor("D1", doubled, false)).toEqual({ kind: "place", stallId: "d" });
  });
});

describe("saying what the import will do", () => {
  it("counts the actions", () => {
    expect(countActions([{ kind: "new" }, { kind: "elsewhere" }, { kind: "stay", stallId: "a" }, { kind: "place", stallId: "b" }])).toEqual({ create: 1, place: 1, move: 0, stay: 1 });
  });

  it("names only what happens", () => {
    const counts = (create: number, place: number, move: number) => ({ create, place, move, stay: 4 });
    expect(importButtonLabel(counts(5, 0, 0))).toBe("Create 5 stalls");
    expect(importButtonLabel(counts(1, 0, 0))).toBe("Create 1 stall");
    expect(importButtonLabel(counts(0, 3, 0))).toBe("Place 3 stalls");
    expect(importButtonLabel(counts(5, 3, 2))).toBe("Create 5, place 3, move 2");
    expect(importButtonLabel(counts(0, 0, 0))).toBe("Create stalls");
    expect(importSummary(counts(5, 0, 0))).toBe("5 stalls will be created");
    expect(importSummary(counts(0, 0, 0))).toBe("No stalls will be created");
    expect(importSummary(counts(0, 1, 2))).toBe("1 stall will be placed and 2 moved");
    expect(importSummary(counts(5, 3, 2))).toBe("5 stalls will be created, 3 placed and 2 moved");
  });
});
