import { describe, expect, it } from "vitest";
import type { Participation } from "@/hooks/exhibitor/useParticipations";
import { dashboardConfirmed, exhibitorGreeting, netStallSpendDisplay } from "./exhibitorDashboard";

const p = (id: string, status: string, startDate: string, endDate = startDate) =>
  ({ id, status, exhibition: { startDate, endDate } }) as unknown as Participation;

describe("dashboardConfirmed", () => {
  const now = Date.parse("2026-12-12T00:00:00Z");
  it("puts upcoming ones first, soonest at the top, then ended ones, and skips unconfirmed", () => {
    const rows = dashboardConfirmed([
      p("past", "confirmed", "2026-10-01"),
      p("later", "confirmed", "2027-03-01"),
      p("soon", "confirmed", "2026-12-20"),
      p("running", "confirmed", "2026-12-10", "2026-12-14"),
      p("applied", "applied", "2026-12-15"),
    ], now);
    expect(rows.map((row) => [row.participation.id, row.ended])).toEqual([
      ["running", false], ["soon", false], ["later", false], ["past", true],
    ]);
  });
  it("shows at most five", () => {
    const many = Array.from({ length: 8 }, (_, i) => p(`e${i}`, "confirmed", `2027-0${i + 1}-01`));
    expect(dashboardConfirmed(many, now)).toHaveLength(5);
  });
});

describe("exhibitorGreeting", () => {
  const now = Date.parse("2026-12-19T12:00:00Z");
  const old = "2026-11-01T00:00:00Z";
  const today = "2026-12-19T09:00:00Z";
  it("welcomes a new exhibitor with the next step", () => {
    const unnamed = exhibitorGreeting({ businessName: null, participationCount: 0, accountCreatedAt: old, now });
    expect(unnamed.isNew).toBe(true);
    expect(unnamed.title).toBe("Welcome,");
    expect(unnamed.isNew && unnamed.nextStep.to).toBe("/exhibitor-dashboard/business/profile");
    // Named at sign-up today, nothing applied for yet.
    const named = exhibitorGreeting({ businessName: "Acme", participationCount: 0, accountCreatedAt: today, now });
    expect(named.isNew && named.nextStep.to).toBe("/exhibitor-dashboard/discover");
  });
  it("welcomes everyone else back", () => {
    expect(exhibitorGreeting({ businessName: "Acme", participationCount: 0, accountCreatedAt: old, now })).toEqual({ isNew: false, title: "Welcome back," });
    expect(exhibitorGreeting({ businessName: null, participationCount: 2, accountCreatedAt: today, now }).isNew).toBe(false);
    expect(exhibitorGreeting({ businessName: null, participationCount: null, accountCreatedAt: today, now }).isNew).toBe(false);
  });
});

describe("netStallSpendDisplay", () => {
  const base = { selectionRequired: false, roleKnown: true, canViewFinancials: true, paymentsError: false, netSpend: 1200, participationCount: 1, format: (v: number) => `₹${v}` };
  it("shows the spend to those who may see it", () => {
    expect(netStallSpendDisplay(base)).toBe("₹1200");
    expect(netStallSpendDisplay({ ...base, netSpend: undefined })).toBe("₹0");
    expect(netStallSpendDisplay({ ...base, paymentsError: true })).toBe("Unavailable");
    expect(netStallSpendDisplay({ ...base, selectionRequired: true })).toBe("Select business");
  });
  it("says plainly when the role cannot see payments", () => {
    expect(netStallSpendDisplay({ ...base, canViewFinancials: false })).toBe("Owners and admins only");
  });
  it("shows ₹0 to a brand-new account with nothing booked", () => {
    const fresh = { ...base, roleKnown: false, canViewFinancials: false, netSpend: undefined };
    expect(netStallSpendDisplay({ ...fresh, participationCount: 0 })).toBe("₹0");
    expect(netStallSpendDisplay({ ...fresh, participationCount: null })).toBe("₹0");
    expect(netStallSpendDisplay({ ...fresh, participationCount: 3 })).toBe("—");
  });
});
