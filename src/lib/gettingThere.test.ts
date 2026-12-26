import { describe, expect, it } from "vitest";
import { entranceLine, gettingThereRows, parkingLine } from "./gettingThere";

const area = { id: "p1", name: "P1", description: null, type: "multilevel" as const, totalSpaces: 400, accessibleSpaces: 12, evChargingSpaces: 8 };
const gate = { id: "g1", name: "Gate 1", description: "Opposite the metro exit", type: "main" as const, isAccessible: true };

describe("gettingThere", () => {
  it("describes a parking area with its type and spaces", () => {
    expect(parkingLine(area)).toBe("P1 · Multi-level · 400 spaces (12 accessible, 8 EV charging)");
    expect(parkingLine({ ...area, type: "other", totalSpaces: 1, accessibleSpaces: 0, evChargingSpaces: 0 })).toBe("P1 · 1 space");
    expect(parkingLine({ ...area, totalSpaces: 0, evChargingSpaces: 0 })).toBe("P1 · Multi-level · 12 accessible");
  });

  it("describes an entrance", () => {
    expect(entranceLine(gate)).toBe("Gate 1 · Main entrance · Step-free");
    expect(entranceLine({ ...gate, type: "secondary", isAccessible: false })).toBe("Gate 1");
  });

  it("puts the organizer's words first and leaves out empty rows", () => {
    expect(gettingThereRows({ transitInfo: "  ", parkingInfo: null })).toEqual([]);
    const rows = gettingThereRows({ transitInfo: "MG Road metro, exit 2", parkingInfo: "Free in the basement", parkingAreas: [area], entrances: [gate] });
    expect(rows.map((row) => row.label)).toEqual(["Public transport", "Parking", "Entrances"]);
    expect(rows[1].lines.map((line) => line.text)).toEqual(["Free in the basement", "P1 · Multi-level · 400 spaces (12 accessible, 8 EV charging)"]);
    expect(rows[2].lines[0].note).toBe("Opposite the metro exit");
  });
});
