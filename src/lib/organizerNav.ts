import type { NavItem } from "@/components/dashboard/DashboardSidebar";

/** Pages that only make sense for exhibitions: they list exhibitors and stalls of exhibitions. */
export const EXHIBITION_ONLY_PATHS = ["/organizer/exhibitors", "/organizer/stalls"];

/**
 * Hides the exhibition-only pages from an organizer who runs no exhibition (a conference or concert
 * organizer has no use for Stalls). `hasExhibition` is undefined while it is still unknown or if it
 * could not be loaded, and then nothing is hidden. The page being viewed always stays in the menu.
 */
export function filterNavForEventKinds(items: NavItem[], hasExhibition: boolean | undefined, pathname: string): NavItem[] {
  if (hasExhibition !== false) return items;
  return items.filter(
    (item) => !EXHIBITION_ONLY_PATHS.includes(item.path) || pathname === item.path || pathname.startsWith(item.path + "/"),
  );
}
