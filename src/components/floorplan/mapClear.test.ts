import { describe, expect, it } from "vitest";
import { scrollForStall } from "./mapClear";

// A 768 px high window: the header ends at 180, the details card starts at 450.
const clear = { top: 180, bottom: 450 };

describe("scrollForStall", () => {
  it("leaves the page alone when the stall can be seen", () => {
    expect(scrollForStall({ top: 300, bottom: 340 }, clear)).toBe(0);
  });
  it("scrolls down just enough to lift the stall above the card", () => {
    expect(scrollForStall({ top: 500, bottom: 540 }, clear)).toBe(102);
  });
  it("scrolls back up when the stall is behind the header", () => {
    expect(scrollForStall({ top: 100, bottom: 140 }, clear)).toBe(-92);
  });
  it("keeps the top of a stall too large for the space clear of the header", () => {
    expect(scrollForStall({ top: 300, bottom: 700 }, clear)).toBe(108);
  });
});
