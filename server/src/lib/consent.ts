import { prisma } from "./prisma";

/** Bump when the terms or privacy policy change in a way people must re-accept. */
export const TERMS_VERSION = "2026-12-22";

/** Records that a person accepted the terms and privacy policy (DPDP proof of consent). Never throws into signup. */
export async function recordTermsConsent(userId: string, source: "signup" | "email_code_signup" | "google_signup" | "guest_account_opened"): Promise<void> {
  try {
    await prisma.consentRecord.create({ data: { userId, purpose: "TERMS_AND_PRIVACY", version: TERMS_VERSION, source } });
  } catch (err) {
    console.error("Failed to record consent:", err);
  }
}
