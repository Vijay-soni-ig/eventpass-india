import type { User } from "@prisma/client";
import { isPlatformStaffRole, platformAccess } from "./platformRoles";

export function serializeUser(user: User) {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    phone: user.phone,
    userType: user.userType,
    platformRole: user.platformRole,
    /** Staff only: what each admin area allows this person. Null for full administrators and everyone else. */
    platformAccess: isPlatformStaffRole(user.platformRole) ? platformAccess(user.platformRole, user.platformPermissions) : null,
    emailVerified: user.emailVerifiedAt != null,
    twoFactorEnabled: user.twoFactorEnabledAt != null,
    createdAt: user.createdAt,
  };
}
