import type { Prisma, User } from "@prisma/client";
import { isPlatformAdmin, organizerIdsWithPermission } from "./access";
import { lockOrganizerForEntitlement } from "./entitlementService";
import { organizerCan, type Permission } from "./permissions";
import { prisma } from "./prisma";

export type PaymentPermission = Extract<Permission, "payment:view" | "payment:manage">;

/**
 * Serialize organizer payment reads and mutations with membership revocation,
 * role changes and organizer suspension. The caller's permission is re-read
 * only after acquiring the same organizer row lock used by those mutations.
 */
export async function lockAndCheckOrganizerPaymentPermission(
  tx: Prisma.TransactionClient,
  organizerId: string,
  user: User,
  permission: PaymentPermission,
): Promise<boolean> {
  await lockOrganizerForEntitlement(tx, organizerId);
  const organizer = await tx.organizer.findUnique({
    where: { id: organizerId },
    select: { id: true },
  });
  if (!organizer) return false;
  if (isPlatformAdmin(user)) return true;

  const membership = await tx.organizerMembership.findFirst({
    where: {
      organizerId,
      userId: user.id,
      status: "active",
      organizer: { suspended: false },
    },
    select: { role: true, customPermissions: true },
  });
  return Boolean(membership && organizerCan(membership, permission));
}

/** The caller's organizers with payment:view, each re-checked under its lock, then `work` in the same transaction. */
export async function withAuthorizedPaymentOrganizers<T>(user: User, work: (tx: Prisma.TransactionClient, organizerIds: string[]) => Promise<T>) {
  const organizerIds = await organizerIdsWithPermission(user, "payment:view");
  return prisma.$transaction(async (tx) => {
    const authorized: string[] = [];
    for (const organizerId of [...organizerIds].sort()) {
      if (await lockAndCheckOrganizerPaymentPermission(tx, organizerId, user, "payment:view")) authorized.push(organizerId);
    }
    return work(tx, authorized);
  });
}
