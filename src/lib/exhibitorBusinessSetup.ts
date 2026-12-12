import { isKycInReview, type ExhibitorKycWorkflowStatus } from "@/lib/exhibitorKyc";

/**
 * How far the business setup is, from the steps an exhibitor can finish today: the company profile, KYC (organizers
 * need it before stall booking), and bank details for those who manage the business. Bank verification and payouts
 * do not exist yet, so saved bank details count as done. Team has no "done" state and is not counted.
 */
export function businessSetupProgress(input: {
  profileCompletion: number;
  kycStatus: ExhibitorKycWorkflowStatus | null | undefined;
  bankDetailsProvided: boolean;
  includeBank: boolean;
}) {
  const kycScore = input.kycStatus === "verified" ? 100 : isKycInReview(input.kycStatus) ? 50 : 0;
  const steps = [
    { label: "complete the company profile", score: input.profileCompletion },
    {
      label: isKycInReview(input.kycStatus) ? "wait for KYC review" : input.kycStatus === "resubmission_required" ? "fix and resubmit KYC" : "submit KYC",
      score: kycScore,
    },
    ...(input.includeBank ? [{ label: "add bank details", score: input.bankDetailsProvided ? 100 : 0 }] : []),
  ];
  const percent = Math.round(steps.reduce((sum, step) => sum + step.score, 0) / steps.length);
  return { percent, remaining: steps.filter((step) => step.score < 100).map((step) => step.label) };
}
