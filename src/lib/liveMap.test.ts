import { describe, expect, it } from "vitest";
import { busiestStalls, COLDEST_HEAT, heatLevel, pulseLevels, quietStalls, recentActivity, summarizeLive, timeAgo, type LiveStall } from "./liveMap";

const NOW = new Date("2026-06-10T12:00:00Z").getTime();
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const H = 3_600_000;

const stall = (over: Partial<LiveStall> & { id: string }): LiveStall => ({
  code: over.id,
  stallType: "standard",
  zone: null,
  price: 10000,
  status: "available",
  reservedAt: null,
  updatedAt: ago(H),
  exhibitorName: null,
  holdActive: false,
  heldForName: null,
  ...over,
});

describe("summarizeLive", () => {
  it("counts each state once and adds up the money", () => {
    const s = summarizeLive([
      stall({ id: "a" }),
      stall({ id: "b", holdActive: true, heldForName: "Acme" }),
      stall({ id: "c", status: "reserved", price: 20000 }),
      stall({ id: "d", status: "sold", price: 30000 }),
      stall({ id: "e", status: "sold", price: 5000 }),
    ]);
    expect(s).toMatchObject({ total: 5, available: 1, held: 1, reserved: 1, sold: 2, soldValue: 35000, reservedValue: 20000, bookedPercent: 80 });
  });
  it("copes with no stalls", () => {
    expect(summarizeLive([])).toMatchObject({ total: 0, bookedPercent: 0 });
  });
});

describe("heatLevel", () => {
  it("fades with age and is zero for free stalls", () => {
    const sold = (age: number) => heatLevel({ status: "sold", updatedAt: ago(age) }, NOW);
    expect(sold(10 * 60_000)).toBe(1);
    expect(sold(3 * H)).toBe(0.8);
    expect(sold(20 * H)).toBe(0.6);
    expect(sold(2 * 24 * H)).toBe(0.4);
    expect(sold(5 * 24 * H)).toBe(0.25);
    expect(sold(30 * 24 * H)).toBe(COLDEST_HEAT);
    expect(heatLevel({ status: "available", updatedAt: ago(1) }, NOW)).toBe(0);
    expect(heatLevel({ status: "reserved", updatedAt: "garbage" }, NOW)).toBe(COLDEST_HEAT);
  });
});

describe("timeAgo", () => {
  it("reads naturally", () => {
    expect(timeAgo(ago(10_000), NOW)).toBe("just now");
    expect(timeAgo(ago(5 * 60_000), NOW)).toBe("5 min ago");
    expect(timeAgo(ago(3 * H), NOW)).toBe("3 h ago");
    expect(timeAgo(ago(24 * H), NOW)).toBe("1 day ago");
    expect(timeAgo(ago(72 * H), NOW)).toBe("3 days ago");
  });
});

describe("recentActivity", () => {
  it("lists booked stalls newest first and limits the list", () => {
    const list = recentActivity(
      [stall({ id: "free" }), stall({ id: "old", status: "sold", updatedAt: ago(48 * H) }), stall({ id: "new", status: "reserved", updatedAt: ago(H / 2) }), stall({ id: "mid", status: "sold", updatedAt: ago(5 * H) })],
      2
    );
    expect(list.map((s) => s.id)).toEqual(["new", "mid"]);
  });
});

describe("live hall pulse", () => {
  const pulse = [
    { stallId: "busy", last15: 4, last60: 10 },
    { stallId: "some", last15: 0, last60: 1 },
    { stallId: "none", last15: 0, last60: 0 },
  ];

  it("scales scans to the busiest stall, with a visible floor for any scan", () => {
    const levels = pulseLevels(pulse);
    expect(levels.get("busy")).toBe(1);
    expect(levels.get("some")).toBe(COLDEST_HEAT);
    expect(levels.has("none")).toBe(false);
    expect(pulseLevels([]).size).toBe(0);
  });

  it("lists the busiest and the quiet booked stalls", () => {
    const stalls = [
      stall({ id: "busy", code: "A2", status: "sold" }),
      stall({ id: "some", code: "A1", status: "sold" }),
      stall({ id: "q10", code: "B10", status: "sold" }),
      stall({ id: "q2", code: "B2", status: "reserved" }),
      stall({ id: "free", code: "C1" }),
    ];
    expect(busiestStalls(stalls, pulse).map((row) => row.stall.id)).toEqual(["busy", "some"]);
    expect(quietStalls(stalls, pulse).map((s) => s.id)).toEqual(["q2", "q10"]);
  });
});
