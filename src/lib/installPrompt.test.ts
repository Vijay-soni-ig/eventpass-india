import { describe, expect, it } from "vitest";
import { DISMISS_MS, EMPTY_STATE, MIN_VISITS, recordVisit, shouldOffer } from "./installPrompt";

describe("install prompt rules", () => {
  it("counts one visit per day", () => {
    const a = recordVisit(EMPTY_STATE, "2026-12-10");
    expect(recordVisit(a, "2026-12-10").visits).toBe(1);
    expect(recordVisit(a, "2026-12-11").visits).toBe(2);
  });

  it("waits for a returning visitor", () => {
    expect(shouldOffer({ ...EMPTY_STATE, visits: MIN_VISITS - 1 }, 1000, false)).toBe(false);
    expect(shouldOffer({ ...EMPTY_STATE, visits: MIN_VISITS }, 1000, false)).toBe(true);
  });

  it("never offers inside the installed app or after install", () => {
    expect(shouldOffer({ ...EMPTY_STATE, visits: 5 }, 1000, true)).toBe(false);
    expect(shouldOffer({ ...EMPTY_STATE, visits: 5, installed: true }, 1000, false)).toBe(false);
  });

  it("stays quiet for 30 days after a dismissal", () => {
    const state = { ...EMPTY_STATE, visits: 5, dismissedAt: 1_000_000 };
    expect(shouldOffer(state, 1_000_000 + DISMISS_MS - 1, false)).toBe(false);
    expect(shouldOffer(state, 1_000_000 + DISMISS_MS, false)).toBe(true);
  });
});
