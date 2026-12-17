import type { NavItem } from "@/components/dashboard/DashboardSidebar";

/**
 * The tab title for a dashboard screen, from the sidebar item that matches the current path (the most specific
 * one wins), e.g. "Payments | Organizer | ExhibitTix". Screen-reader users hear the title on every navigation,
 * so each screen needs its own. Returns null when no item matches.
 */
export function dashboardPageTitle(pathname: string, navItems: Pick<NavItem, "label" | "path" | "alsoActivePrefixes">[], brandLabel: string): string | null {
  const portal = brandLabel.replace(/^ExhibitTix\s*/i, "").trim();
  let best: { label: string; length: number } | null = null;
  for (const item of navItems) {
    const prefixes = [item.path, ...(item.alsoActivePrefixes ?? [])];
    for (const prefix of prefixes) {
      const base = prefix.replace(/\/+$/, "");
      const matches = pathname === base || pathname.startsWith(`${base}/`);
      if (matches && (!best || base.length > best.length)) best = { label: item.label, length: base.length };
    }
  }
  if (!best) return null;
  return [best.label, portal, "ExhibitTix"].filter(Boolean).join(" | ");
}
