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
  it("is browse-only until approval and after a stall is held", () => {
    expect(readOnlyReason(p("applied"), true, null)).toMatch(/approves/);
    expect(readOnlyReason(p("stall_reserved"), true, null)).toMatch(/already hold/);
    expect(readOnlyReason(p("confirmed"), true, null)).toMatch(/confirmed/);
  });
});
