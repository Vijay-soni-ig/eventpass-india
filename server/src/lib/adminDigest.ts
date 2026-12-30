import { ORGANIZER_AWAITING_VERIFICATION } from "./platformAttention";
import { prisma } from "./prisma";
import { listFlaggedStuckPayments } from "./stuckPayments";
import { getOpsAlertRecipients, sendOpsEmail } from "./opsAlert";

/**
 * "What is waiting for you" email for the people who run ExhibitTix.
 *
 * Everything that needs a Super Admin used to sit in an admin screen and nobody was told. This counts
 * the open queues and sends one short email to OPS_ALERT_EMAIL:
 *  - when the list changed and the last email is at least 3 hours old, or
 *  - once a day while anything is still waiting (so a forgotten queue keeps nagging).
 * Nothing waiting means no email. The email carries counts, ages and links only, never names or amounts.
 * State is kept in memory: after a restart the next check sends once. Runs in the notification worker.
 */
export const DIGEST_CHECK_EVERY_MS = 15 * 60_000;
export const DIGEST_MIN_GAP_ON_CHANGE_MS = 3 * 60 * 60_000;
export const DIGEST_REPEAT_AFTER_MS = 24 * 60 * 60_000;
const DAY = 86_400_000;

export interface WaitingItem {
  id: string;
  label: string;
  count: number;
  /** Whole days the oldest one has been waiting. */
  oldestDays: number;
  path: string;
}

function ageDays(date: Date | null | undefined, now: number): number {
  return date ? Math.max(0, Math.floor((now - date.getTime()) / DAY)) : 0;
}

export async function collectWaitingWork(now = Date.now()): Promise<WaitingItem[]> {
  const [payoutCount, payoutOldest, bankCount, kycCount, exhibitorKycCount, exhibitorKycOldest, supportCount, supportOldest, dataCount, dataOldest, disputeCount, disputeOldest, reviewCount, reviewOldest, stuck] =
    await Promise.all([
      prisma.organizerPayout.count({ where: { status: "REQUESTED" } }),
      prisma.organizerPayout.findFirst({ where: { status: "REQUESTED" }, orderBy: { requestedAt: "asc" }, select: { requestedAt: true } }),
      prisma.organizer.count({ where: { suspended: false, bankVerified: false, payoutAccount: { isNot: null } } }),
      prisma.organizer.count({ where: ORGANIZER_AWAITING_VERIFICATION }),
      prisma.exhibitorBusiness.count({ where: { kycWorkflowStatus: { in: ["submitted", "under_review"] } } }),
      prisma.exhibitorBusiness.findFirst({ where: { kycWorkflowStatus: { in: ["submitted", "under_review"] } }, orderBy: { updatedAt: "asc" }, select: { updatedAt: true } }),
      prisma.supportTicket.count({ where: { status: "open", organizerId: null, exhibitorBusinessId: null } }),
      prisma.supportTicket.findFirst({ where: { status: "open", organizerId: null, exhibitorBusinessId: null }, orderBy: { createdAt: "asc" }, select: { createdAt: true } }),
      prisma.dataRequest.count({ where: { status: "PENDING" } }),
      prisma.dataRequest.findFirst({ where: { status: "PENDING" }, orderBy: { createdAt: "asc" }, select: { createdAt: true } }),
      prisma.paymentDispute.count({ where: { status: { in: ["OPEN", "UNDER_REVIEW"] } } }),
      prisma.paymentDispute.findFirst({ where: { status: { in: ["OPEN", "UNDER_REVIEW"] } }, orderBy: { createdAt: "asc" }, select: { createdAt: true } }),
      prisma.event.count({ where: { reviewRequestedAt: { not: null }, reviewApprovedAt: null, reviewRejectedAt: null, archivedAt: null } }),
      prisma.event.findFirst({ where: { reviewRequestedAt: { not: null }, reviewApprovedAt: null, reviewRejectedAt: null, archivedAt: null }, orderBy: { reviewRequestedAt: "asc" }, select: { reviewRequestedAt: true } }),
      listFlaggedStuckPayments(),
    ]);

  const items: WaitingItem[] = [
    { id: "stuck-payments", label: "Customers charged but not confirmed", count: stuck.length, oldestDays: ageDays(stuck[0]?.createdAt, now), path: "/platform/money" },
    { id: "disputes", label: "Card disputes needing evidence", count: disputeCount, oldestDays: ageDays(disputeOldest?.createdAt, now), path: "/platform/money" },
    { id: "payouts", label: "Payout requests to send", count: payoutCount, oldestDays: ageDays(payoutOldest?.requestedAt, now), path: "/platform/payouts" },
    { id: "bank-checks", label: "Organizer bank accounts to verify", count: bankCount, oldestDays: 0, path: "/platform/payouts" },
    { id: "organizer-kyc", label: "Organizers waiting for verification", count: kycCount, oldestDays: 0, path: "/platform/organizers" },
    { id: "exhibitor-kyc", label: "Exhibitor documents to review", count: exhibitorKycCount, oldestDays: ageDays(exhibitorKycOldest?.updatedAt, now), path: "/platform/exhibitors/kyc-review" },
    { id: "event-reviews", label: "Events waiting for review", count: reviewCount, oldestDays: ageDays(reviewOldest?.reviewRequestedAt, now), path: "/platform/event-reviews" },
    { id: "support", label: "Open support tickets", count: supportCount, oldestDays: ageDays(supportOldest?.createdAt, now), path: "/platform/support" },
    { id: "data-requests", label: "Data and erasure requests (30-day limit)", count: dataCount, oldestDays: ageDays(dataOldest?.createdAt, now), path: "/platform/data-requests" },
  ];
  return items.filter((item) => item.count > 0);
}

export function digestSignature(items: WaitingItem[]): string {
  return items.map((item) => `${item.id}:${item.count}`).join("|");
}

export function buildDigest(items: WaitingItem[], baseUrl: string): { subject: string; lines: string[] } {
  const total = items.reduce((sum, item) => sum + item.count, 0);
  const base = baseUrl.replace(/\/$/, "");
  return {
    subject: `ExhibitTix: ${total} thing${total === 1 ? "" : "s"} waiting for you`,
    lines: [
      "These are waiting for a Super Admin:",
      "",
      ...items.map((item) => `- ${item.label}: ${item.count}${item.oldestDays > 0 ? ` (oldest ${item.oldestDays} day${item.oldestDays === 1 ? "" : "s"})` : ""}\n  ${base}${item.path}`),
      "",
      "You get this when the list changes (at most every 3 hours) and once a day while anything is waiting. Nothing waiting means no email.",
    ],
  };
}

let lastCheckedAt = 0;
let lastSentAt = 0;
let lastSignature = "";

export function resetAdminDigestStateForTests(): void {
  lastCheckedAt = 0;
  lastSentAt = 0;
  lastSignature = "";
}

/** Decides whether to send now. Returns true when an email went out. */
export async function runAdminDigestTick(now = Date.now(), { force = false } = {}): Promise<boolean> {
  if (!force && now - lastCheckedAt < DIGEST_CHECK_EVERY_MS) return false;
  lastCheckedAt = now;
  if (getOpsAlertRecipients().length === 0) return false;
  const items = await collectWaitingWork(now);
  if (items.length === 0) {
    lastSignature = "";
    return false;
  }
  const signature = digestSignature(items);
  const changed = signature !== lastSignature;
  const sinceLast = now - lastSentAt;
  if (!((changed && sinceLast >= DIGEST_MIN_GAP_ON_CHANGE_MS) || sinceLast >= DIGEST_REPEAT_AFTER_MS)) return false;
  const { subject, lines } = buildDigest(items, process.env.APP_BASE_URL ?? "http://localhost:5173");
  const sent = await sendOpsEmail(subject, lines);
  if (sent) {
    lastSentAt = now;
    lastSignature = signature;
  }
  return sent;
}
