import { describe, expect, it } from "vitest";
import { registrationSummary, registrationTabFromParam, registrationViewCounts } from "./registrationList";

const totals = { total: 12, pending: 2, confirmed: 7, cancelled: 2, waitlisted: 1 };

describe("registrationViewCounts", () => {
  it("maps the analytics totals onto the tiles", () => {
    expect(registrationViewCounts(totals)).toEqual({ ALL: 12, PENDING: 2, CONFIRMED: 7, WAITLISTED: 1, CANCELLED: 2 });
    expect(registrationViewCounts({ total: 1, pending: 0, confirmed: 1, cancelled: 0 })?.WAITLISTED).toBe(0);
    expect(registrationViewCounts(null)).toBeNull();
  });
});

describe("registrationSummary", () => {
  it("counts pending registrations as holding a spot", () => {
    expect(registrationSummary({ enabled: true, capacity: 20, requiresApproval: true, waitlistEnabled: true }, totals))
      .toBe("Registration open · 9 of 20 spots taken · You approve each registration · Waitlist on");
  });

  it("says when there is no limit or registration is closed", () => {
    expect(registrationSummary({ enabled: false, capacity: null, requiresApproval: false }, totals))
      .toBe("Registration closed · No capacity limit · Approved automatically");
    expect(registrationSummary(null, totals)).toBeNull();
  });
});

describe("registrationTabFromParam", () => {
  it("falls back to the list", () => {
    expect(registrationTabFromParam("settings")).toBe("settings");
    expect(registrationTabFromParam("nope")).toBe("list");
    expect(registrationTabFromParam(null)).toBe("list");
  });
});
