/**
 * Who may do what in the admin area (/api/platform/*).
 *
 * super_admin: everything. support and finance are staff roles for people who should not have full control:
 * both can read most of the admin area, but may only change the things listed here, and some areas stay
 * hidden from them completely. Anything not listed is denied, so a new admin route is safe by default.
 */
export type PlatformRoleName = "super_admin" | "support" | "finance";

export const STAFF_ROLES: PlatformRoleName[] = ["support", "finance"];

const HIDDEN: Record<"support" | "finance", string[]> = {
  support: ["/admins", "/settings", "/payouts", "/pricing-versions", "/plan-catalogue", "/payment-reconciliation", "/money", "/broadcasts", "/site-pages"],
  finance: ["/admins", "/settings", "/support", "/data-requests", "/early-access", "/notification-log", "/broadcasts", "/site-pages", "/newsletter"],
};

const MAY_CHANGE: Record<"support" | "finance", string[]> = {
  support: ["/support"],
  finance: ["/money", "/payouts", "/plan-purchases"],
};

function under(path: string, prefix: string) {
  return path === prefix || path.startsWith(`${prefix}/`);
}

/** `path` is the URL path after /api/platform, e.g. "/money/issues". */
export function platformRoleMayAccess(role: PlatformRoleName | null | undefined, method: string, path: string): boolean {
  if (role === "super_admin") return true;
  if (role !== "support" && role !== "finance") return false;
  if (HIDDEN[role].some((prefix) => under(path, prefix))) return false;
  if (method === "GET" || method === "HEAD") return true;
  return MAY_CHANGE[role].some((prefix) => under(path, prefix));
}

export function isPlatformStaffRole(role: string | null | undefined): role is "support" | "finance" {
  return role === "support" || role === "finance";
}
