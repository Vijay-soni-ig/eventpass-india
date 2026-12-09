import { describe, expect, it } from "vitest";
import { formatPlace } from "./place";

describe("formatPlace", () => {
  it("joins venue and city", () => {
    expect(formatPlace("Journey Hall", "Ahmedabad")).toBe("Journey Hall, Ahmedabad");
  });

  it("drops repeated parts and a city the venue already names", () => {
    expect(formatPlace("Kochrab Ashram, Kochrab Ashram, ashram road, Ahmedabad", "Ahmedabad")).toBe("Kochrab Ashram, ashram road, Ahmedabad");
    expect(formatPlace("Town Hall, PUNE", "Pune")).toBe("Town Hall, PUNE");
  });

  it("handles missing parts", () => {
    expect(formatPlace(null, "Pune")).toBe("Pune");
    expect(formatPlace("Town Hall", undefined)).toBe("Town Hall");
    expect(formatPlace(" ", null)).toBe("");
  });
});
