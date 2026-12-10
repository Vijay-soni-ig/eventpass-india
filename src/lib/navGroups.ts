import type { NavItem } from "@/components/dashboard/DashboardSidebar";

export interface NavGroup {
  /** Undefined for the leading items that sit above any heading (e.g. Dashboard). */
  section?: string;
  items: NavItem[];
}

/** Splits the flat nav list into runs of consecutive items sharing a section. */
export function groupNavItems(items: NavItem[]): NavGroup[] {
  const groups: NavGroup[] = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last && last.section === item.section) last.items.push(item);
    else groups.push({ section: item.section, items: [item] });
  }
  return groups;
}

export function isNavItemActive(item: NavItem, pathname: string, homePath: string): boolean {
  if (item.path === homePath) {
    if (pathname === homePath || pathname === `${homePath}/`) return true;
  } else if (pathname === item.path || pathname.startsWith(`${item.path}/`)) {
    return true;
  }
  return (item.alsoActivePrefixes ?? []).some((prefix) => pathname.startsWith(prefix));
}

const STORAGE_PREFIX = "eventpass_nav_closed:";

/** Sections the user folded away, remembered per portal. */
export function readClosedSections(portalKey: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFIX + portalKey);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === "string") : []);
  } catch {
    return new Set();
  }
}

export function writeClosedSections(portalKey: string, closed: Set<string>): void {
  try {
    window.localStorage.setItem(STORAGE_PREFIX + portalKey, JSON.stringify([...closed]));
  } catch {
    // Storage can be unavailable (private mode); folding then lasts only for this visit.
  }
}
