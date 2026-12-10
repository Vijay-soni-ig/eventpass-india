import type { WhatsAppCampaign } from "@/hooks/organizer/useWhatsAppCampaigns";

/**
 * What a campaign's status means to the organizer. A queued campaign is
 * "Sending" while messages are still waiting and "Sent" once every recipient
 * has a result; a cancelled draft was discarded before anything went out.
 */
export function campaignStatus(campaign: Pick<WhatsAppCampaign, "status" | "recipientCount" | "sentCount" | "failedCount">): { badge: string; label: string } {
  switch (campaign.status) {
    case "DRAFT":
      return { badge: "draft", label: "Draft" };
    case "SCHEDULED":
      return { badge: "pending", label: "Scheduled" };
    case "CANCELLED":
      return { badge: "cancelled", label: "Discarded" };
    case "COMPLETED":
      return { badge: "completed", label: "Sent" };
    default: {
      const waiting = campaign.recipientCount - campaign.sentCount - campaign.failedCount;
      return waiting > 0 ? { badge: "in_progress", label: "Sending" } : { badge: "completed", label: "Sent" };
    }
  }
}

/** "12 sent · 1 failed · 3 waiting", leaving out the parts that are zero. */
export function campaignDelivery(campaign: Pick<WhatsAppCampaign, "status" | "recipientCount" | "sentCount" | "failedCount">): string | null {
  if (campaign.status === "DRAFT" || campaign.status === "CANCELLED" || campaign.recipientCount === 0) return null;
  const waiting = Math.max(0, campaign.recipientCount - campaign.sentCount - campaign.failedCount);
  const parts = [`${campaign.sentCount} sent`];
  if (campaign.failedCount) parts.push(`${campaign.failedCount} failed`);
  if (waiting) parts.push(`${waiting} waiting`);
  return `${parts.join(" · ")} of ${campaign.recipientCount}`;
}

export const AUDIENCE_LABEL: Record<WhatsAppCampaign["audience"], string> = {
  CONFIRMED_REGISTRATIONS: "Confirmed registrations",
  TICKET_HOLDERS: "Ticket holders",
};
