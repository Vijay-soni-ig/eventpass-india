import { describe, expect, it } from "vitest";
import type { Participation } from "@/hooks/exhibitor/useParticipations";
import { dashboardConfirmed } from "./exhibitorDashboard";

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
