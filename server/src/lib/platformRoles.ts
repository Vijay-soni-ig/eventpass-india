/**
 * Who may do what in the admin area (/api/platform/*).
 *
 * super_admin: everything. support and finance are staff: each area of the admin area is hidden, view only or
 * view and change for them. The role gives a starting set, and a full administrator can set any area differently
 * for one person (User.platformPermissions). Administrator accounts are never available to staff, and a route
 * that is in no area is denied, so a new admin route is safe by default.
 */
export type PlatformRoleName = "super_admin" | "support" | "finance";
export type StaffRoleName = Exclude<PlatformRoleName, "super_admin">;
export type AccessLevel = "none" | "view" | "manage";
export type PlatformPermissions = Record<string, "view" | "manage">;

export const STAFF_ROLES: StaffRoleName[] = ["support", "finance"];

export interface PlatformArea {
  key: string;
  label: string;
  paths: string[];
  /** False when the area has nothing to change. */
  canManage: boolean;
  defaults: Record<StaffRoleName, AccessLevel>;
}

const area = (key: string, label: string, paths: string[], support: AccessLevel, finance: AccessLevel, canManage = true): PlatformArea =>
  ({ key, label, paths, canManage, defaults: { support, finance } });

export const PLATFORM_AREAS: PlatformArea[] = [
  area("overview", "Reports, audit logs and search", ["/reports", "/audit-logs", "/lookup", "/seo-health"], "view", "view", false),
  area("organizers", "Organizers, including KYC, suspension and their subscription", ["/organizers"], "view", "view"),
  area("exhibitors", "Exhibitors and KYC review", ["/exhibitors"], "view", "view"),
  area("users", "All users: contact details, logins and suspension", ["/users"], "view", "view"),
  area("visitors", "Visitors", ["/visitors"], "view", "view"),
  area("events", "Events, exhibitions, reviews, reported comments and venues", ["/events", "/exhibitions", "/event-reviews", "/comment-reports", "/venues"], "view", "view"),
  area("catalogue", "Categories, languages, formats, cities and the expo calendar", ["/event-categories", "/event-languages", "/event-formats", "/cities", "/expo-calendar"], "view", "view"),
  area("promotion", "Homepage banners and featured listings", ["/homepage-banners", "/featured-listings"], "view", "view"),
  area("payments", "Payments, subscriptions and plans in use", ["/payments", "/subscriptions", "/plans"], "view", "view", false),
  area("plan_purchases", "Plan purchases and their refunds", ["/plan-purchases"], "view", "manage"),
  area("money", "Money problems and refunds", ["/money"], "none", "manage"),
  area("payouts", "Payouts and bank accounts", ["/payouts"], "none", "manage"),
  area("reconciliation", "Payment reconciliation", ["/payment-reconciliation"], "none", "view"),
  area("pricing", "Plan prices and platform fees", ["/pricing-versions", "/plan-catalogue"], "none", "view"),
  area("support", "Support tickets", ["/support"], "manage", "none"),
  area("data_requests", "Privacy data requests", ["/data-requests"], "view", "none"),
  area("outreach", "Newsletter, early access and notification log", ["/newsletter", "/early-access", "/notification-log"], "view", "none", false),
  area("broadcasts", "Announcements to users", ["/broadcasts"], "none", "none"),
  area("site_pages", "Terms, privacy and refund pages", ["/site-pages"], "none", "none"),
  area("settings", "Platform settings", ["/settings"], "none", "none"),
];

export const AREA_KEYS = PLATFORM_AREAS.map((a) => a.key);

function under(path: string, prefix: string) {
  return path === prefix || path.startsWith(`${prefix}/`);
}

export function isPlatformStaffRole(role: string | null | undefined): role is StaffRoleName {
  return role === "support" || role === "finance";
}

function isMap(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** What this staff member can do in every area: their own settings if they have any, else their role's. */
export function platformAccess(role: StaffRoleName, custom?: unknown): Record<string, AccessLevel> {
  return Object.fromEntries(PLATFORM_AREAS.map((a) => {
    if (!isMap(custom)) return [a.key, a.defaults[role]];
    const level = custom[a.key];
    if (level === "manage") return [a.key, a.canManage ? "manage" : "view"];
    return [a.key, level === "view" ? "view" : "none"];
  }));
}

/** The settings to store for a person: null when they are just the role's own. */
export function storedPlatformPermissions(role: PlatformRoleName, requested: PlatformPermissions | null | undefined): PlatformPermissions | null {
  if (role === "super_admin" || !requested) return null;
  const next = platformAccess(role, requested);
  const base = platformAccess(role);
  if (AREA_KEYS.every((key) => next[key] === base[key])) return null;
  return Object.fromEntries(Object.entries(next).filter(([, level]) => level !== "none")) as PlatformPermissions;
}

/** `path` is the URL path after /api/platform, e.g. "/money/issues". */
export function platformRoleMayAccess(role: PlatformRoleName | null | undefined, method: string, path: string, custom?: unknown): boolean {
  if (role === "super_admin") return true;
  if (!isPlatformStaffRole(role)) return false;
  const reading = method === "GET" || method === "HEAD";
  // Every staff member can open the admin home page.
  if (under(path, "/dashboard")) return reading;
  const match = PLATFORM_AREAS.find((a) => a.paths.some((prefix) => under(path, prefix)));
  if (!match) return false;
  const level = platformAccess(role, custom)[match.key];
  return reading ? level !== "none" : level === "manage";
}
