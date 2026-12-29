import { describe, expect, it } from "vitest";
import { aheadText, mustWait, nextLook } from "./saleLine";

const now = Date.parse("2027-01-02T10:00:00Z");

describe("the waiting line", () => {
  it("says in words how many are in front", () => {
    expect(aheadText(0)).toBe("You're next");
    expect(aheadText(1)).toBe("1 person ahead of you");
    expect(aheadText(1500)).toBe("1,500 people ahead of you");
    expect(aheadText(2001)).toBe("More than 2,000 people ahead of you");
  });

  it("asks again when something can have changed", () => {
    expect(nextLook({ state: "waiting", opensAt: null, ahead: 4, minutes: null, pollSeconds: 5 }, now)).toBe(5000);
    expect(nextLook({ state: "in", until: "2027-01-02T10:10:00Z" }, now)).toBe(601_000);
    expect(nextLook({ state: "in", until: "2027-01-02T09:00:00Z" }, now)).toBe(1000);
    expect(nextLook({ state: "early", opensAt: "2027-01-05T10:00:00Z", joinFrom: "2027-01-05T09:30:00Z" }, now)).toBe(300_000);
    expect(nextLook({ state: "missed" }, now)).toBe(false);
    expect(nextLook({ state: "none" }, now)).toBe(false);
  });

  it("lets people look at a sold-out sale", () => {
    expect(mustWait({ state: "sold_out" })).toBe(false);
    expect(mustWait({ state: "in", until: "2027-01-02T10:10:00Z" })).toBe(false);
    expect(mustWait(undefined)).toBe(false);
    expect(mustWait({ state: "missed" })).toBe(true);
  });
});
