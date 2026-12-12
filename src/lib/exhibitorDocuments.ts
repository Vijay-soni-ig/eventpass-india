import type { ExhibitorDocument } from "@/hooks/exhibitor/useDocuments";
import { isKycInReview, type ExhibitorKycWorkflowStatus } from "@/lib/exhibitorKyc";

export const DOCUMENT_CATEGORY_LABEL: Record<ExhibitorDocument["category"], string> = {
  general: "General document",
  gst_certificate: "GST certificate",
  pan_card: "PAN card",
  business_registration: "Business registration (CIN / LLPIN / Shop Act)",
  identity_proof: "Identity proof",
  authorization_letter: "Authorization letter",
  bank_proof: "Bank proof",
};

/** Required before KYC can be submitted (server/src/routes/documents.ts REQUIRED_KYC_CATEGORIES). GST is optional. */
export const REQUIRED_KYC_DOCUMENTS: { category: ExhibitorDocument["category"]; label: string; inSentence: string }[] = [
  { category: "pan_card", label: "PAN card", inSentence: "PAN card" },
  { category: "business_registration", label: "Business registration certificate", inSentence: "business registration certificate" },
];

/** A KYC document that was submitted or approved stays until the review is done; the server refuses to archive it. */
export function canArchiveDocument(doc: Pick<ExhibitorDocument, "category" | "reviewStatus">): boolean {
  return doc.category === "general" || doc.reviewStatus === "rejected" || doc.reviewStatus === "not_submitted" || doc.reviewStatus === "not_required";
}

/**
 * Why KYC cannot be submitted yet, in the server's own words, or null when it can. Mirrors POST /api/documents/kyc/submit
 * so the button is only offered when the submission will be accepted.
 */
export function kycSubmitBlocker(
  documents: ExhibitorDocument[],
  workflowStatus: ExhibitorKycWorkflowStatus | null | undefined,
  numbers: { pan?: string | null; registrationNumber?: string | null } = {},
): string | null {
  if (isKycInReview(workflowStatus)) return "Your KYC submission is already under review.";
  const kycDocuments = documents.filter((doc) => !doc.archivedAt && doc.category !== "general");
  if (kycDocuments.length === 0) return "Upload your PAN card and business registration certificate first.";
  const present = new Set(kycDocuments.map((doc) => doc.category));
  const missing = REQUIRED_KYC_DOCUMENTS.filter((required) => !present.has(required.category)).map((required) => required.inSentence);
  if (missing.length > 0) return `Upload your ${missing.join(" and ")} before submitting. A GST certificate is optional.`;
  const missingNumbers = [!numbers.pan?.trim() ? "PAN" : null, !numbers.registrationNumber?.trim() ? "business registration number" : null].filter(Boolean);
  if (missingNumbers.length > 0) return `Add your ${missingNumbers.join(" and ")} on the KYC verification page before submitting.`;
  if (kycDocuments.some((doc) => doc.reviewStatus === "rejected")) return "Archive rejected documents and upload replacements before submitting.";
  if (!kycDocuments.some((doc) => doc.reviewStatus === "not_submitted")) {
    if (kycDocuments.some((doc) => doc.reviewStatus === "pending_review")) return "Your KYC submission is already under review.";
    if (kycDocuments.every((doc) => doc.reviewStatus === "approved")) return "All your KYC documents are approved.";
    return "Upload a new document to submit.";
  }
  return null;
}
