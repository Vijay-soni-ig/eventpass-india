import { describe, expect, it } from "vitest";
import { readableCode } from "./eventLabels";

describe("readableCode", () => {
  it("turns stored codes into plain words", () => {
    expect(readableCode("PAYMENT_PENDING")).toBe("Payment pending");
    expect(readableCode("applied")).toBe("Applied");
    expect(readableCode("PUBLISHED")).toBe("Published");
    expect(readableCode(null)).toBe("");
  });
});
