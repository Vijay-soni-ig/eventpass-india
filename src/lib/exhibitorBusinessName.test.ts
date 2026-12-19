import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/apiClient";
import { BUSINESS_NAME_NOT_SET, businessDisplayName, businessNameError, isBusinessNameRequiredError, needsBusinessName } from "./exhibitorBusinessName";

describe("business name helpers", () => {
  it("shows the real name, or a plain note when none is set", () => {
    expect(businessDisplayName("Sharma Textiles")).toBe("Sharma Textiles");
    expect(businessDisplayName("  ")).toBe(BUSINESS_NAME_NOT_SET);
    expect(businessDisplayName(null)).toBe(BUSINESS_NAME_NOT_SET);
  });

  it("asks for a name only when there is none", () => {
    expect(needsBusinessName(undefined)).toBe(true);
    expect(needsBusinessName("")).toBe(true);
    expect(needsBusinessName("  ")).toBe(true);
    expect(needsBusinessName("Acme")).toBe(false);
  });

  it("checks the name like the sign-up form", () => {
    expect(businessNameError("")).toBe("Enter your business name.");
    expect(businessNameError(" A ")).toBe("Business name must be at least 2 characters.");
    expect(businessNameError("x".repeat(161))).toBe("Business name must be 160 characters or fewer.");
    expect(businessNameError(" Acme Exhibits ")).toBeNull();
  });

  it("recognises the server's name-required refusal", () => {
    expect(isBusinessNameRequiredError(new ApiError(422, "Add your business name", undefined, undefined, { code: "BUSINESS_NAME_REQUIRED" }))).toBe(true);
    expect(isBusinessNameRequiredError(new ApiError(409, "Already applied", undefined, undefined, { error: "Already applied" }))).toBe(false);
    expect(isBusinessNameRequiredError(new Error("network"))).toBe(false);
  });
});
