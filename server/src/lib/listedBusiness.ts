import type { Prisma } from "@prisma/client";

/** Prisma filter for exhibitor businesses that may be shown to the public. */
export const listedBusinessWhere: Prisma.ExhibitorBusinessWhereInput = {
  directoryListed: true,
  suspended: false,
  kycWorkflowStatus: "verified",
  companyName: { not: null },
};
