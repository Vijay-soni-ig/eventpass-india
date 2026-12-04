import { describe, expect, it } from "vitest";
import { formatArea, metresPerUnitFromLength, priceFromArea, readScale, sizeLabelFromScale, stallAreaSqm } from "./planScale";
import { areaLabelFor } from "@/components/floorplan/floorPlanView";

describe("plan scale", () => {
  it("derives a scale from a real length", () => {
    expect(metresPerUnitFromLength(50, 1000)).toBe(0.05);
    expect(metresPerUnitFromLength(3, 60)).toBe(0.05);
    expect(metresPerUnitFromLength(0, 10)).toBeNull();
    expect(metresPerUnitFromLength(10, 0)).toBeNull();
    expect(metresPerUnitFromLength(10, Number.NaN)).toBeNull();
    expect(metresPerUnitFromLength(1e7, 1)).toBeNull();
  });

  it("computes areas, labels and prices like the server", () => {
    expect(stallAreaSqm(100, 60, 0.05)).toBe(15);
    expect(sizeLabelFromScale(100, 60, 0.05)).toBe("3 x 5 m");
    expect(sizeLabelFromScale(70, 50, 0.05)).toBe("2.5 x 3.5 m");
    expect(priceFromArea(15, 1000, 100)).toBe(15000);
    expect(priceFromArea(7.3, 1234, 500)).toBe(9000);
  });

  it("formats areas", () => {
    expect(formatArea(15)).toBe("15 sq m");
    expect(formatArea(7.46)).toBe("7.5 sq m");
    expect(formatArea(1234.6)).toBe("1,235 sq m");
  });

  it("reads the API's decimal-string scale defensively", () => {
    expect(readScale("0.050000")).toBe(0.05);
    expect(readScale(null)).toBeNull();
    expect(readScale("")).toBeNull();
    expect(readScale("abc")).toBeNull();
    expect(readScale(0)).toBeNull();
    expect(readScale(5000)).toBeNull();
  });
});

describe("areaLabelFor", () => {
  const objects = [{ stallId: "a", width: 100, height: 60 }, { stallId: "b", width: "200", height: "100" }];
  it("shows an area only for a calibrated plan and a stall on it", () => {
    expect(areaLabelFor({ scaleMetresPerUnit: 0.05, objects }, "a")).toBe("15 sq m");
    expect(areaLabelFor({ scaleMetresPerUnit: "0.05", objects }, "b")).toBe("50 sq m");
    expect(areaLabelFor({ scaleMetresPerUnit: null, objects }, "a")).toBeNull();
    expect(areaLabelFor({ objects }, "a")).toBeNull();
    expect(areaLabelFor({ scaleMetresPerUnit: 0.05, objects }, "zzz")).toBeNull();
  });
});
