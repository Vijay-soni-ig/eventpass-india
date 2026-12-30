import { describe, expect, it } from "vitest";
import { createScanGate } from "./scanRepeat";

describe("createScanGate", () => {
  it("counts a code that stays in view once, however long it is held up", () => {
    const gate = createScanGate(3000);
    expect(gate.isNew("A", 0)).toBe(true);
    gate.taken("A", 0);
    for (let now = 100; now <= 20_000; now += 100) expect(gate.isNew("A", now)).toBe(false);
  });

  it("counts the same code again after it was away", () => {
    const gate = createScanGate(3000);
    gate.taken("A", 0);
    expect(gate.isNew("A", 2999)).toBe(false);
    expect(gate.isNew("A", 6000)).toBe(true);
  });

  it("takes the next visitor's code straight away", () => {
    const gate = createScanGate(3000);
    gate.taken("A", 0);
    expect(gate.isNew("B", 50)).toBe(true);
  });

  it("offers a code again when it wasn't taken, because the last one was still being checked", () => {
    const gate = createScanGate(3000);
    gate.taken("A", 0);
    expect(gate.isNew("B", 100)).toBe(true);
    expect(gate.isNew("B", 200)).toBe(true);
  });
});
