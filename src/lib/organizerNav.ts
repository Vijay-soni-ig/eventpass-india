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

export interface NavGroupMember {
  label: string;
  path: string;
}

/**
 * Menu entries that open one area with several pages. The sidebar shows one item per area; the pages inside it
 * are reached by the tabs at the top of each page (see SectionTabs). Order matters: the first page the person is
 * allowed to see is where the menu item goes.
 */
export const ORGANIZER_NAV_GROUPS: Array<{ id: string; label: string; section: string; members: NavGroupMember[] }> = [
  {
    id: "attendees",
    label: "Attendees",
    section: "Audience",
    members: [
      { label: "Visitors", path: "/organizer/visitors" },
      { label: "Registrations", path: "/organizer/registrations" },
      { label: "Tickets", path: "/organizer/tickets" },
    ],
  },
  {
    id: "promote",
    label: "Promote",
    section: "Promote",
    members: [
      { label: "Marketing", path: "/organizer/marketing" },
      { label: "Feature your event", path: "/organizer/promotions" },
    ],
  },
];

/**
 * Replaces the pages of each group that are in `items` (already filtered by permission) with one item that opens
 * the first of them, and stays highlighted on all of them. A group with a single visible page keeps its own name.
 * `template` supplies the icon for the merged item.
 */
export function mergeNavGroups(items: NavItem[], icons: Record<string, NavItem["icon"]>): NavItem[] {
  const result: NavItem[] = [];
  const done = new Set<string>();
  for (const item of items) {
    const group = ORGANIZER_NAV_GROUPS.find((g) => g.members.some((m) => m.path === item.path));
    if (!group) {
      result.push(item);
      continue;
    }
    if (done.has(group.id)) continue;
    done.add(group.id);
    const visible = group.members.filter((m) => items.some((i) => i.path === m.path));
    if (visible.length < 2) {
      result.push(item);
      continue;
    }
    const first = items.find((i) => i.path === visible[0].path)!;
    result.push({
      label: group.label,
      icon: icons[group.id] ?? first.icon,
      path: first.path,
      alsoActivePrefixes: visible.map((m) => m.path),
      section: group.section,
    });
  }
  return result;
}
