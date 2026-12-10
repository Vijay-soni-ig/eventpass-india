import type { BannerStatus, PromotionBanner } from "@/hooks/organizer/usePromotions";

export type BannerGroup = "action" | "current" | "past";

const GROUP_OF_STATUS: Record<BannerStatus, BannerGroup> = {
  AWAITING_PAYMENT: "action",
  PENDING: "current",
  APPROVED: "current",
  PAUSED: "current",
  REJECTED: "past",
  WITHDRAWN: "past",
  EXPIRED: "past",
  REFUNDED: "past",
};

const ORDER: Record<BannerStatus, number> = {
  AWAITING_PAYMENT: 0, APPROVED: 1, PENDING: 2, PAUSED: 3, REJECTED: 4, EXPIRED: 5, WITHDRAWN: 6, REFUNDED: 7,
};

/** Which section a booking belongs in. A confirmed banner whose last day has passed is history. */
export function bannerGroup(banner: Pick<PromotionBanner, "status" | "endsAt">, now = new Date()): BannerGroup {
  if (banner.status === "APPROVED" && new Date(banner.endsAt).getTime() < now.getTime()) return "past";
  return GROUP_OF_STATUS[banner.status];
}

/** Bookings split into "needs your action", "current" and "past", each soonest first (past: newest first). */
export function groupBanners<T extends Pick<PromotionBanner, "status" | "startsAt" | "endsAt">>(banners: T[], now = new Date()) {
  const groups: Record<BannerGroup, T[]> = { action: [], current: [], past: [] };
  for (const banner of banners) groups[bannerGroup(banner, now)].push(banner);
  const soonest = (a: T, b: T) => ORDER[a.status] - ORDER[b.status] || a.startsAt.localeCompare(b.startsAt);
  groups.action.sort(soonest);
  groups.current.sort(soonest);
  groups.past.sort((a, b) => b.endsAt.localeCompare(a.endsAt));
  return groups;
}

/** For a confirmed banner, whether it is showing now, starts later, or has ended. */
export function confirmedBannerTiming(banner: Pick<PromotionBanner, "status" | "startsAt" | "endsAt">, now = new Date()): "live" | "upcoming" | "ended" | null {
  if (banner.status !== "APPROVED") return null;
  if (new Date(banner.endsAt).getTime() < now.getTime()) return "ended";
  if (new Date(banner.startsAt).getTime() > now.getTime()) return "upcoming";
  return "live";
}
