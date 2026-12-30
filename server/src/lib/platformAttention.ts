import { prisma } from "./prisma";
import { listFlaggedStuckPayments } from "./stuckPayments";
import type { PlatformAttentionItem } from "./analyticsService";

/** Days an erasure or data request may wait before it is overdue (the platform's own promise to people). */
export const DATA_REQUEST_DEADLINE_DAYS = 30;
/** Start warning this many days before the deadline. */
export const DATA_REQUEST_WARN_DAYS = 7;
const DAY = 86_400_000;
const EXHIBITOR_PAPERS_WAITING = { suspended: false, kycWorkflowStatus: { in: ["submitted" as const, "under_review" as const] } };
/** Organizers are verified before money is paid out to them, so one who has given no bank account yet is not waiting for anything. */
export const ORGANIZER_AWAITING_VERIFICATION = { suspended: false, kycStatus: "pending" as const, payoutAccount: { isNot: null } };

export function dataRequestSeverity(oldestCreatedAt: Date, now: number): { severity: PlatformAttentionItem["severity"]; daysLeft: number } {
  const ageDays = Math.floor((now - oldestCreatedAt.getTime()) / DAY);
  const daysLeft = DATA_REQUEST_DEADLINE_DAYS - ageDays;
  if (daysLeft < 0) return { severity: "critical", daysLeft };
  if (daysLeft <= DATA_REQUEST_WARN_DAYS) return { severity: "warning", daysLeft };
  return { severity: "info", daysLeft };
}

/**
 * Items for the admin dashboard that no one would otherwise see until a legal clock or a card network
 * deadline is missed: waiting data/erasure requests (oldest first) and card disputes that still need evidence.
 */
export async function pendingDutyAttention(now = Date.now()): Promise<PlatformAttentionItem[]> {
  const items: PlatformAttentionItem[] = [];
  const [requests, oldest, disputes, reviews, stuck, payoutsWaiting, oldestPayout, papersWaiting, oldestPapers] = await Promise.all([
    prisma.dataRequest.count({ where: { status: "PENDING" } }),
    prisma.dataRequest.findFirst({ where: { status: "PENDING" }, orderBy: { createdAt: "asc" }, select: { createdAt: true } }),
    prisma.paymentDispute.findMany({ where: { status: { in: ["OPEN", "UNDER_REVIEW"] } }, select: { respondBy: true, createdAt: true }, orderBy: { createdAt: "asc" } }),
    prisma.event.findMany({ where: { reviewRequestedAt: { not: null }, reviewApprovedAt: null, reviewRejectedAt: null, archivedAt: null }, select: { reviewRequestedAt: true }, orderBy: { reviewRequestedAt: "asc" } }),
    listFlaggedStuckPayments(),
    prisma.organizerPayout.count({ where: { status: "REQUESTED" } }),
    prisma.organizerPayout.findFirst({ where: { status: "REQUESTED" }, orderBy: { requestedAt: "asc" }, select: { requestedAt: true } }),
    prisma.exhibitorBusiness.count({ where: EXHIBITOR_PAPERS_WAITING }),
    prisma.document.findFirst({ where: { archivedAt: null, reviewStatus: "pending_review", submittedAt: { not: null }, business: { is: EXHIBITOR_PAPERS_WAITING } }, orderBy: { submittedAt: "asc" }, select: { submittedAt: true } }),
  ]);

  if (requests > 0 && oldest) {
    const { severity, daysLeft } = dataRequestSeverity(oldest.createdAt, now);
    items.push({
      id: "data-requests-waiting",
      severity,
      title: daysLeft < 0 ? "Data requests are overdue" : "Data requests waiting",
      context: `${requests} request${requests === 1 ? "" : "s"} waiting. The oldest ${daysLeft < 0 ? `is ${-daysLeft} day${daysLeft === -1 ? "" : "s"} past` : `has ${daysLeft} day${daysLeft === 1 ? "" : "s"} left of`} the ${DATA_REQUEST_DEADLINE_DAYS}-day limit.`,
      timestamp: oldest.createdAt,
      actionLabel: "Review requests",
      actionHref: "/platform/data-requests",
    });
  }

  if (disputes.length > 0) {
    const overdue = disputes.filter((d) => d.respondBy && d.respondBy.getTime() < now).length;
    const soonest = disputes.map((d) => d.respondBy).filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime())[0];
    items.push({
      id: "payment-disputes-open",
      severity: overdue > 0 ? "critical" : "warning",
      title: "Card disputes need evidence",
      context: `${disputes.length} open dispute${disputes.length === 1 ? "" : "s"}${soonest ? `, earliest reply due ${soonest.toISOString().slice(0, 10)}` : ""}${overdue > 0 ? ` (${overdue} past due)` : ""}`,
      timestamp: disputes[0].createdAt,
      actionLabel: "Open money problems",
      actionHref: "/platform/money",
    });
  }

  if (stuck.length > 0) {
    items.push({
      id: "payments-charged-not-confirmed",
      severity: "critical",
      title: "Customers charged but not confirmed",
      context: `${stuck.length} payment${stuck.length === 1 ? "" : "s"} captured at the gateway but still open here (${stuck.slice(0, 3).map((p) => p.id.slice(0, 8)).join(", ")}). Resend the payment.captured webhook from the gateway dashboard.`,
      timestamp: stuck[0].createdAt,
      actionLabel: "Open money problems",
      actionHref: "/platform/money",
    });
  }

  if (payoutsWaiting > 0 && oldestPayout) {
    const waitingDays = Math.floor((now - oldestPayout.requestedAt.getTime()) / DAY);
    items.push({
      id: "payouts-waiting",
      severity: waitingDays >= 2 ? "warning" : "info",
      title: "Organizer payouts waiting",
      context: `${payoutsWaiting} payout request${payoutsWaiting === 1 ? "" : "s"} waiting to be sent. The oldest has waited ${waitingDays} day${waitingDays === 1 ? "" : "s"}.`,
      timestamp: oldestPayout.requestedAt,
      actionLabel: "Open payouts",
      actionHref: "/platform/payouts",
    });
  }

  if (papersWaiting > 0) {
    const since = oldestPapers?.submittedAt ?? new Date(now);
    items.push({
      id: "exhibitor-papers-waiting",
      // Exhibitors are told 24 to 48 hours, and can't book a stall until this is done.
      severity: now - since.getTime() >= 2 * DAY ? "critical" : "warning",
      title: "Exhibitors waiting for verification",
      context: `${papersWaiting} exhibitor${papersWaiting === 1 ? "" : "s"} sent business papers and can't book a stall until you check them. We promise 24 to 48 hours.`,
      timestamp: since,
      actionLabel: "Check papers",
      actionHref: "/platform/exhibitors/kyc-review",
    });
  }

  if (reviews.length > 0 && reviews[0].reviewRequestedAt) {
    items.push({
      id: "event-reviews-waiting",
      severity: "warning",
      title: "Events waiting for review",
      context: `${reviews.length} event${reviews.length === 1 ? "" : "s"} waiting for approval before going live. The organizer cannot publish until you decide.`,
      timestamp: reviews[0].reviewRequestedAt,
      actionLabel: "Review events",
      actionHref: "/platform/event-reviews",
    });
  }
  return items;
}
