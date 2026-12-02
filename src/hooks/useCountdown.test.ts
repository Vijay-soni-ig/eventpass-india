import { describe, expect, it } from "vitest";
import { formatCountdown } from "./useCountdown";

describe("formatCountdown", () => {
  it("formats minutes and seconds, rounding up so 0:00 means expired", () => {
    expect(formatCountdown(3_599_000)).toBe("59:59");
    expect(formatCountdown(3_600_000)).toBe("1:00:00");
    expect(formatCountdown(61_500)).toBe("1:02");
    expect(formatCountdown(0)).toBe("0:00");
  });
});
