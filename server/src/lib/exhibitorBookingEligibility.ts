import type { ExhibitorKycStatus, Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "./prisma";
import { logAudit } from "./audit";

/**
 * Money-moving exhibitor actions (reserving a stall, starting a stall payment)
 * are only allowed for businesses whose KYC has been APPROVED by a platform
 * admin and that are not suspended.
 *
 * `kycWorkflowStatus === "verified"` is the single source of truth: it is only
 * ever set by the platform KYC review (platformExhibitorKyc.ts) once every
 * active KYC document is approved, and manual KYC toggling is disabled.
 * Browsing events and viewing stall availability/pricing are NOT gated.
 */
export type BookingBlockCode =
  | "BUSINESS_NOT_FOUND"
  | "BUSINESS_SUSPENDED"
  | "KYC_NOT_SUBMITTED"
  | "KYC_UNDER_REVIEW"
  | "KYC_RESUBMISSION_REQUIRED";

export type BookingEligibility =
  | { eligible: true }
  | { eligible: false; code: BookingBlockCode; message: string; kycStatus: ExhibitorKycStatus | null };

type EligibilityInput = { suspended: boolean; kycWorkflowStatus: ExhibitorKycStatus } | null | undefined;

const KYC_PATH_HINT = "Complete KYC verification under KYC Verification in your exhibitor dashboard.";

/** Pure decision function — no database access, easy to unit test. */
export function evaluateBookingEligibility(business: EligibilityInput): BookingEligibility {
  if (!business) {
    return { eligible: false, code: "BUSINESS_NOT_FOUND", message: "Exhibitor business not found.", kycStatus: null };
  }
  if (business.suspended) {
    return {
      eligible: false,
      code: "BUSINESS_SUSPENDED",
      message: "Your exhibitor account is suspended, so stall bookings and payments are unavailable. Contact support.",
      kycStatus: business.kycWorkflowStatus,
    };
  }
  switch (business.kycWorkflowStatus) {
    case "verified":
      return { eligible: true };
    case "submitted":
    case "under_review":
      return {
        eligible: false,
        code: "KYC_UNDER_REVIEW",
        message: "Your KYC is still under review. You can book stalls once it has been approved.",
        kycStatus: business.kycWorkflowStatus,
      };
    case "resubmission_required":
      return {
        eligible: false,
        code: "KYC_RESUBMISSION_REQUIRED",
        message: `Your KYC was not approved. Resubmit corrected documents to book stalls. ${KYC_PATH_HINT}`,
        kycStatus: business.kycWorkflowStatus,
      };
    default:
      return {
        eligible: false,
        code: "KYC_NOT_SUBMITTED",
        message: `KYC approval is required before you can book a stall or pay. ${KYC_PATH_HINT}`,
        kycStatus: business.kycWorkflowStatus,
      };
  }
}

type Db = PrismaClient | Prisma.TransactionClient;

/** Reads the business and evaluates eligibility. Pass a transaction client to evaluate under the business-row lock. */
export async function getBookingEligibility(businessId: string, db: Db = prisma): Promise<BookingEligibility> {
  const business = await db.exhibitorBusiness.findUnique({
    where: { id: businessId },
    select: { suspended: true, kycWorkflowStatus: true },
  });
  return evaluateBookingEligibility(business);
}

/** HTTP body for a blocked attempt (always 403 — the caller is authenticated but not permitted). */
export function bookingBlockedBody(eligibility: Extract<BookingEligibility, { eligible: false }>) {
  return { error: eligibility.message, code: eligibility.code, kycStatus: eligibility.kycStatus };
}

/** Audit a blocked attempt so repeated bypass attempts are visible to platform admins. */
export async function auditBlockedBooking(params: {
  actorUserId: string;
  businessId: string;
  action: "stall_reserve" | "stall_payment";
  participationId: string;
  eligibility: Extract<BookingEligibility, { eligible: false }>;
}): Promise<void> {
  try {
    await logAudit({
      actorUserId: params.actorUserId,
      action: "exhibitor.booking_blocked_kyc",
      entityType: "ExhibitorBusiness",
      entityId: params.businessId,
      metadata: {
        attempted: params.action,
        participationId: params.participationId,
        reason: params.eligibility.code,
        kycStatus: params.eligibility.kycStatus,
      },
    });
  } catch (error) {
    // Auditing must never turn a correct 403 into a 500.
    console.error("Failed to audit blocked exhibitor booking:", error);
  }
}
