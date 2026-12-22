import type { PlatformFeaturedListing } from "@/hooks/platform/useFeaturedListings";

type StateInput = Pick<PlatformFeaturedListing, "status" | "paidAt" | "startsAt" | "showing" | "refundInProgress">;

/** One plain label for an admin, worked out from the listing and its refund. */
export function featuredListingState(l: StateInput): { label: string; variant: "success" | "warning" | "outline" | "secondary" } {
  if (l.status === "REFUNDED") return { label: "Refunded", variant: "secondary" };
  if (l.refundInProgress) return { label: "Refund on the way", variant: "warning" };
  if (l.paidAt && !l.startsAt) return { label: "Paid, not started", variant: "warning" };
  if (l.status === "ACTIVE") return l.showing ? { label: "Showing now", variant: "success" } : { label: "Paid, hidden", variant: "warning" };
  if (l.status === "AWAITING_PAYMENT") return { label: "Waiting for payment", variant: "outline" };
  return l.paidAt ? { label: "Ended", variant: "outline" } : { label: "Not paid", variant: "outline" };
}
