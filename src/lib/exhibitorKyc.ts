import type { Business } from "@/types/exhibitor";
import { isValidGstin } from "@/lib/gstin";

export type ExhibitorKycWorkflowStatus = Business["kycWorkflowStatus"];

interface KycStatusMeta {
  /** Plain-language label shown to the exhibitor. */
  label: string;
  /** Key understood by <StatusBadge> (controls the colour only). */
  badge: string;
}

// Single source of truth for how the exhibitor-facing UI describes the KYC
// workflow. Always derive from `kycWorkflowStatus`: the legacy `kycStatus`
// field only knows pending/verified, so it reads "pending" while documents are
// actually under review or have been rejected — and the server also omits it
// for team members without finance permission.
export const KYC_STATUS_META: Record<ExhibitorKycWorkflowStatus, KycStatusMeta> = {
  pending: { label: "Not submitted", badge: "pending" },
  submitted: { label: "Submitted", badge: "in_progress" },
  under_review: { label: "Under review", badge: "in_progress" },
  resubmission_required: { label: "Resubmission required", badge: "failed" },
  verified: { label: "Verified", badge: "verified" },
};

export function getKycMeta(status: ExhibitorKycWorkflowStatus | null | undefined): KycStatusMeta {
  return KYC_STATUS_META[status ?? "pending"] ?? KYC_STATUS_META.pending;
}

export function isKycInReview(status: ExhibitorKycWorkflowStatus | null | undefined): boolean {
  return status === "submitted" || status === "under_review";
}

export type KycDocumentCategory = "gst_certificate" | "pan_card" | "business_registration";

export interface KycFieldConfig {
  /** Business column the number is stored in. */
  field: "gst" | "pan" | "registrationNumber";
  category: KycDocumentCategory;
  title: string;
  subtitle: string;
  numberLabel: string;
  placeholder: string;
  maxLength: number;
  /** Mirrors the server validation in server/src/routes/business.ts. */
  pattern: RegExp;
  formatHint: string;
  uploadLabel: string;
  /** Optional fields (GST) never block submission, but are validated when filled in. */
  required: boolean;
  /** Extra validation beyond `pattern` (e.g. GSTIN check character). Return an error message or null. */
  extraCheck?: (value: string) => string | null;
}

// The records an exhibitor verifies: PAN and business registration are
// required; GST is optional (not every business is GST registered). Patterns intentionally match
// the server's `upsertSchema`, so a value that passes here is accepted there.
export const KYC_FIELDS: KycFieldConfig[] = [
  {
    field: "gst",
    category: "gst_certificate",
    title: "GST Registration",
    subtitle: "GSTIN certificate",
    numberLabel: "GSTIN",
    placeholder: "27AABCU9603R1ZN",
    maxLength: 15,
    pattern: /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/i,
    formatHint: "Optional — only if you are GST registered (15 characters)",
    uploadLabel: "Upload GST certificate",
    required: false,
    extraCheck: (value) => (isValidGstin(value) ? null : "This GSTIN is not valid — please check the number"),
  },
  {
    field: "pan",
    category: "pan_card",
    title: "PAN Card",
    subtitle: "Business PAN",
    numberLabel: "PAN",
    placeholder: "ABCDE1234F",
    maxLength: 10,
    pattern: /^[A-Z]{5}[0-9]{4}[A-Z]$/i,
    formatHint: "10 characters, e.g. ABCDE1234F",
    uploadLabel: "Upload PAN card",
    required: true,
  },
  {
    field: "registrationNumber",
    category: "business_registration",
    title: "Business Registration",
    subtitle: "CIN / LLPIN / Shop Act",
    numberLabel: "Registration number",
    placeholder: "U74999DL2020PTC123456",
    maxLength: 30,
    pattern: /^[A-Z0-9][A-Z0-9/ -]{3,29}$/i,
    formatHint: "CIN, LLPIN or Shop Act number",
    uploadLabel: "Upload registration certificate",
    required: true,
  },
];

export const DOCUMENT_REVIEW_LABEL: Record<string, string> = {
  not_required: "Not required",
  not_submitted: "Uploaded — not submitted yet",
  pending_review: "Pending review",
  approved: "Approved",
  rejected: "Rejected",
};

export interface BookingBlock {
  /** Machine-readable reason, mirrors the server's block codes. */
  code: "BUSINESS_SUSPENDED" | "KYC_NOT_SUBMITTED" | "KYC_UNDER_REVIEW" | "KYC_RESUBMISSION_REQUIRED";
  title: string;
  message: string;
  /** Where the exhibitor can fix it; null when only support can help (suspended). */
  actionLabel: string | null;
  actionPath: string | null;
}

/**
 * UX-only mirror of server/src/lib/exhibitorBookingEligibility.ts. Reserving a
 * stall and paying require APPROVED KYC and an active (not suspended) business.
 * The server enforces this independently on every request — this only lets the
 * UI explain it up front and disable the controls instead of failing on click.
 */
export function getBookingBlock(
  business: Pick<Business, "kycWorkflowStatus" | "suspended"> | null | undefined
): BookingBlock | null {
  if (!business) return null;
  if (business.suspended) {
    return {
      code: "BUSINESS_SUSPENDED",
      title: "Your exhibitor account is suspended",
      message: "Stall bookings and payments are unavailable while your account is suspended. Contact support for help.",
      actionLabel: "Contact support",
      actionPath: "/contact",
    };
  }
  switch (business.kycWorkflowStatus) {
    case "verified":
      return null;
    case "submitted":
    case "under_review":
      return {
        code: "KYC_UNDER_REVIEW",
        title: "KYC approval needed to book",
        message: "Your KYC is under review. You can browse stalls and pricing now, and book once it is approved.",
        actionLabel: "View KYC status",
        actionPath: "/exhibitor-dashboard/kyc",
      };
    case "resubmission_required":
      return {
        code: "KYC_RESUBMISSION_REQUIRED",
        title: "KYC not approved",
        message: "Your KYC was not approved. Resubmit corrected documents to book stalls. You can still browse stalls and pricing.",
        actionLabel: "Fix KYC documents",
        actionPath: "/exhibitor-dashboard/kyc",
      };
    default:
      return {
        code: "KYC_NOT_SUBMITTED",
        title: "Complete KYC to book a stall",
        message: "Booking and payment unlock once your KYC is approved. You can browse stalls and pricing in the meantime.",
        actionLabel: "Start KYC",
        actionPath: "/exhibitor-dashboard/kyc",
      };
  }
}
