import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readPlanViewMode, writePlanViewMode } from "./planViewMode";

function use(storage: Partial<Storage>) {
  Object.defineProperty(window, "localStorage", { value: storage, configurable: true });
}

function fakeStorage(values = new Map<string, string>()): Partial<Storage> {
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  };
}

describe("remembered plan view", () => {
  const original = window.localStorage;
  beforeEach(() => use(fakeStorage()));
  afterEach(() => Object.defineProperty(window, "localStorage", { value: original, configurable: true }));

  it("is 2D until 3D is chosen, and again once 2D is chosen", () => {
    expect(readPlanViewMode()).toBe("2d");
    writePlanViewMode("3d");
    expect(readPlanViewMode()).toBe("3d");
    writePlanViewMode("2d");
    expect(readPlanViewMode()).toBe("2d");
  });

  it("is 2D for any other stored value", () => {
    use(fakeStorage(new Map([["floorPlanView", "vr"]])));
    expect(readPlanViewMode()).toBe("2d");
  });

  it("does not break when storage is blocked", () => {
    const blocked = () => {
      throw new Error("blocked");
    };
    use({ getItem: blocked, setItem: blocked, removeItem: blocked });
    expect(() => writePlanViewMode("3d")).not.toThrow();
    expect(readPlanViewMode()).toBe("2d");
  });
});
