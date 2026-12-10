import { describe, expect, it } from "vitest";
import { confirmedBannerTiming, groupBanners } from "./bannerList";

const now = new Date("2026-12-11T10:00:00Z");
const b = (status: string, startsAt: string, endsAt: string) => ({ status, startsAt, endsAt }) as never;

describe("groupBanners", () => {
  it("puts a banner waiting for payment first and finished ones in history", () => {
    const groups = groupBanners([
      b("APPROVED", "2026-12-01", "2026-12-05"),
      b("PENDING", "2026-12-20", "2026-12-22"),
      b("AWAITING_PAYMENT", "2026-12-15", "2026-12-16"),
      b("APPROVED", "2026-12-10", "2026-12-12"),
      b("REJECTED", "2026-11-01", "2026-11-02"),
    ] as never[], now) as Record<string, Array<{ status: string; startsAt: string }>>;
    expect(groups.action.map((x) => x.status)).toEqual(["AWAITING_PAYMENT"]);
    expect(groups.current.map((x) => `${x.status}:${x.startsAt}`)).toEqual(["APPROVED:2026-12-10", "PENDING:2026-12-20"]);
    expect(groups.past.map((x) => x.status)).toEqual(["APPROVED", "REJECTED"]);
  });
});

describe("confirmedBannerTiming", () => {
  it("says whether a confirmed banner is live, upcoming or over", () => {
    expect(confirmedBannerTiming(b("APPROVED", "2026-12-10", "2026-12-12"), now)).toBe("live");
    expect(confirmedBannerTiming(b("APPROVED", "2026-12-20", "2026-12-22"), now)).toBe("upcoming");
    expect(confirmedBannerTiming(b("APPROVED", "2026-12-01", "2026-12-05"), now)).toBe("ended");
    expect(confirmedBannerTiming(b("PENDING", "2026-12-20", "2026-12-22"), now)).toBeNull();
  });
});
