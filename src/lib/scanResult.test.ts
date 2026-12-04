import { describe, expect, it } from "vitest";
import { scanResultTitle } from "./scanResult";

describe("scanResultTitle", () => {
  it("does not call a found but unpaid ticket 'not found'", () => {
    expect(scanResultTitle("error", "b865c583")).toBe("Cannot Check In");
  });
  it("keeps 'Ticket Not Found' for an unknown code", () => {
    expect(scanResultTitle("error", "unknown")).toBe("Ticket Not Found");
  });
  it("names the other outcomes", () => {
    expect(scanResultTitle("success", "x")).toBe("Check-in Successful");
    expect(scanResultTitle("duplicate", "x")).toBe("Already Checked In");
  });
});
