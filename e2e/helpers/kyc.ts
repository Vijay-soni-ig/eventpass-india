import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

/**
 * Marks the exhibitor business owned by `email` as KYC-approved.
 *
 * Booking a stall or paying now requires approved KYC. Specs that are about the booking
 * journey (not about KYC) use this fixture shortcut, the same way the seed scripts write
 * fixtures straight to the database. The KYC submit-and-review flow itself is covered end to
 * end by exhibitor-kyc-review.spec.ts, which does not use this helper.
 */
export async function markExhibitorKycVerified(email: string): Promise<void> {
  const { PrismaClient } = require("../../server/node_modules/@prisma/client");
  const prisma = new PrismaClient();
  try {
    const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() }, select: { id: true } });
    if (!user) throw new Error(`markExhibitorKycVerified: no user for ${email}`);
    const result = await prisma.exhibitorBusiness.updateMany({
      where: { ownerId: user.id },
      data: { kycWorkflowStatus: "verified", kycStatus: "verified" },
    });
    if (result.count === 0) throw new Error(`markExhibitorKycVerified: no business owned by ${email}`);
  } finally {
    await prisma.$disconnect();
  }
}
