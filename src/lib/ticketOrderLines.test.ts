import { describe, expect, it } from "vitest";
import { ticketOrderLinesLabel } from "./ticketOrderLines";

describe("ticketOrderLinesLabel", () => {
  it("shows a single ticket type as it always has", () => {
    expect(ticketOrderLinesLabel([{ name: "General", quantity: 3 }])).toBe("General × 3");
  });

  it("lists every ticket type of a mixed order", () => {
    expect(ticketOrderLinesLabel([{ name: "Adult", quantity: 2 }, { name: "Student", quantity: 1 }])).toBe("Adult × 2, Student × 1");
  });

  it("leaves out types with nothing bought", () => {
    expect(ticketOrderLinesLabel([{ name: "Adult", quantity: 0 }, { name: "Student", quantity: 1 }])).toBe("Student × 1");
    expect(ticketOrderLinesLabel([])).toBe("");
  });
});
