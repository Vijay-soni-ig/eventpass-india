import type { User } from "@prisma/client";

export function serializeUser(user: User) {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    phone: user.phone,
    userType: user.userType,
    platformRole: user.platformRole,
    emailVerified: user.emailVerifiedAt != null,
    twoFactorEnabled: user.twoFactorEnabledAt != null,
    createdAt: user.createdAt,
  };
}
