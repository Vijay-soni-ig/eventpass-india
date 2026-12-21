import { describe, expect, it } from "vitest";
import { cleanReferralCode, inviteUrl, inviteWhatsAppUrl } from "./inviteLink";

describe("invite links", () => {
  it("accepts a plain code, upper-cased", () => {
    expect(cleanReferralCode(" abcd2345 ")).toBe("ABCD2345");
  });
  it("rejects anything that is not a short letters-and-digits code", () => {
    for (const bad of [null, undefined, "", "abc", "<script>alert(1)</script>", "AB CD 2345", "A".repeat(33)]) {
      expect(cleanReferralCode(bad as string | null | undefined)).toBeNull();
    }
  });
  it("builds the invite and WhatsApp links", () => {
    expect(inviteUrl("ABCD2345")).toBe("https://exhibittix.com/invite?code=ABCD2345");
    expect(inviteUrl("ABCD2345", "http://localhost:5173/")).toBe("http://localhost:5173/invite?code=ABCD2345");
    const wa = new URL(inviteWhatsAppUrl("ABCD2345"));
    expect(wa.origin).toBe("https://wa.me");
    expect(wa.searchParams.get("text")).toContain("https://exhibittix.com/invite?code=ABCD2345");
  });
});
