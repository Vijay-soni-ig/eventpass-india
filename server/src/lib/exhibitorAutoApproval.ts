import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { logAudit } from "./audit";
import { evaluateBookingEligibility } from "./exhibitorBookingEligibility";
import { EntitlementError, assertCanAddExhibitor, lockOrganizerForEntitlement } from "./entitlementService";
import { enqueueExhibitorApplicationReviewed } from "./exhibitorLifecycleNotificationService";

/**
 * Optional organizer setting (Exhibition.autoApproveVerifiedExhibitors, off by default): an application from a
 * KYC-verified, non-suspended business is approved as soon as it is submitted, so the exhibitor can pick a stall
 * straight away. It runs AFTER the application commits and uses the same lock order and plan check as the manual
 * review (application row, then organizer row, then assertCanAddExhibitor), so it can never exceed the exhibitor
 * limit or deadlock with a manual review. Anything that stops it (plan limit, KYC not verified, business suspended,
 * a competing review) simply leaves the application waiting for the organizer. Returns true only when it approved.
 */
export async function autoApproveIfEligible(participationId: string, actorUserId: string): Promise<boolean> {
  try {
    const preview = await prisma.exhibitionExhibitor.findUnique({
      where: { id: participationId },
      select: {
        status: true,
        business: { select: { suspended: true, kycWorkflowStatus: true } },
        exhibition: { select: { autoApproveVerifiedExhibitors: true, organizerId: true } },
      },
    });
    if (!preview || preview.status !== "applied" || !preview.exhibition.autoApproveVerifiedExhibitors) return false;
    if (!evaluateBookingEligibility(preview.business).eligible) return false;

    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "exhibition_exhibitors" WHERE "id" = ${participationId} FOR UPDATE`;
      const current = await tx.exhibitionExhibitor.findUnique({
        where: { id: participationId },
        select: {
          status: true,
          exhibitionId: true,
          exhibitorBusinessId: true,
          business: { select: { suspended: true, kycWorkflowStatus: true } },
          exhibition: { select: { autoApproveVerifiedExhibitors: true, organizerId: true } },
        },
      });
      // Re-check everything under the lock: the organizer may have switched it off, the KYC may have changed, or
      // the organizer may already have reviewed the application by hand.
      if (!current || current.status !== "applied" || !current.exhibition.autoApproveVerifiedExhibitors) return null;
      if (!evaluateBookingEligibility(current.business).eligible) return null;

      await lockOrganizerForEntitlement(tx, current.exhibition.organizerId);
      await assertCanAddExhibitor(tx, current.exhibition.organizerId);
      const updated = await tx.exhibitionExhibitor.updateMany({
        where: { id: participationId, status: "applied" },
        data: { status: "approved" },
      });
      if (updated.count !== 1) return null;
      await enqueueExhibitorApplicationReviewed(tx, participationId, "approved", actorUserId, null);
      return { exhibitionId: current.exhibitionId, exhibitorBusinessId: current.exhibitorBusinessId };
    });
    if (!result) return false;
    await logAudit({
      actorUserId,
      action: "exhibitor_application.auto_approved",
      entityType: "ExhibitionExhibitor",
      entityId: participationId,
      metadata: { exhibitionId: result.exhibitionId, exhibitorBusinessId: result.exhibitorBusinessId },
    });
    return true;
  } catch (err) {
    // A plan limit or any other failure must never turn a successful application into an error.
    if (!(err instanceof EntitlementError) && !(err instanceof Prisma.PrismaClientKnownRequestError)) {
      console.error(JSON.stringify({ event: "exhibitor_auto_approval_failed", participationId }));
    }
    return false;
  }
}
