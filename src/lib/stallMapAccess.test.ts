import { describe, expect, it } from "vitest";
import { readOnlyReason } from "./stallMapAccess";
import type { Participation } from "@/hooks/exhibitor/useParticipations";

const p = (status: Participation["status"]) => ({ status }) as Participation;
const block = { title: "Verification pending", message: "Finish KYC to book." } as never;

describe("readOnlyReason", () => {
  it("lets an approved, permitted, unblocked exhibitor reserve", () => {
    expect(readOnlyReason(p("approved"), true, null)).toBeNull();
  });
  it("is browse-only without the manage permission", () => {
    expect(readOnlyReason(p("approved"), false, null)).toMatch(/cannot reserve/);
  });
  it("explains a booking block", () => {
    expect(readOnlyReason(p("approved"), true, block)).toContain("Verification pending");
  });
  it("is browse-only until approval and once the booking is confirmed", () => {
    expect(readOnlyReason(p("applied"), true, null)).toMatch(/approves/);
    expect(readOnlyReason(p("confirmed"), true, null)).toMatch(/confirmed/);
  });
  it("lets an exhibitor change a stall that is not paid for", () => {
    expect(readOnlyReason(p("stall_reserved"), true, null)).toBeNull();
    expect(readOnlyReason(p("payment_pending"), true, null)).toBeNull();
  });
  it("is browse-only once the event is over or cancelled", () => {
    const at = (exhibition: object) => ({ status: "approved", exhibition }) as unknown as Participation;
    expect(readOnlyReason(at({ status: "live", startDate: "2020-01-01", endDate: "2020-01-02" }), true, null)).toMatch(/over/);
    expect(readOnlyReason(at({ status: "cancelled", startDate: "2099-01-01", endDate: "2099-01-02" }), true, null)).toMatch(/cancelled/);
    expect(readOnlyReason(at({ status: "live", startDate: "2099-01-01", endDate: "2099-01-02" }), true, null)).toBeNull();
  });
});
