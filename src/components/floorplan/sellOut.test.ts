import { describe, expect, it } from "vitest";
import { buildSellOut, REPLAY_STEPS, takenBy, timeAtStep } from "./sellOut";

const day = (n: number) => new Date(Date.UTC(2026, 0, n)).toISOString();

describe("sell-out replay", () => {
  it("orders the plan's taken stalls by time and leaves out free ones and other halls", () => {
    const taken = new Map<string, string | null>([["b", day(5)], ["a", day(2)], ["c", null], ["elsewhere", day(1)]]);
    const sellOut = buildSellOut(["a", "b", "c", "free"], taken);
    expect(sellOut?.entries.map((e) => e.stallId)).toEqual(["a", "b"]);
    expect(sellOut?.untimed).toEqual(["c"]);
    expect(sellOut?.first).toBe(Date.parse(day(2)));
    expect(sellOut?.last).toBe(Date.parse(day(5)));
  });

  it("needs two timed stalls to replay", () => {
    expect(buildSellOut(["a", "b"], new Map([["a", day(1)], ["b", null]]))).toBeNull();
    expect(buildSellOut(["a"], new Map())).toBeNull();
  });

  it("fills up step by step and ends on the real hall", () => {
    const sellOut = buildSellOut(["a", "b", "c", "d"], new Map([["a", day(1)], ["b", day(2)], ["c", day(11)], ["d", null]]))!;
    expect(timeAtStep(sellOut, 0)).toBe(sellOut.first);
    expect(timeAtStep(sellOut, REPLAY_STEPS)).toBe(sellOut.last);
    expect([...takenBy(sellOut, timeAtStep(sellOut, 0))]).toEqual(["a"]);
    expect([...takenBy(sellOut, timeAtStep(sellOut, REPLAY_STEPS / 2))]).toEqual(["a", "b"]);
    expect([...takenBy(sellOut, sellOut.last, true)].sort()).toEqual(["a", "b", "c", "d"]);
  });
});
