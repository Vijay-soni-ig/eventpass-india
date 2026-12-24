import type { NavItem } from "@/components/dashboard/DashboardSidebar";

/**
 * A menu entry that opens one area with several pages: the menu shows one item, and the pages are tabs at the
 * top of each of them. Every page keeps its own address. The first page the person may open is where the item goes.
 */
export interface TabGroup {
  label: string;
  members: { label: string; path: string }[];
}

/** The group's pages that are in `items`, which is already filtered to what the person may open. */
function visibleMembers(group: TabGroup, items: NavItem[]) {
  return group.members.filter((member) => items.some((item) => item.path === member.path));
}

/** Replaces the pages of each group with one item. A group with a single visible page keeps that page's own name. */
export function groupNavByTabs(items: NavItem[], groups: TabGroup[]): NavItem[] {
  const done = new Set<TabGroup>();
  return items.flatMap((item) => {
    const group = groups.find((g) => g.members.some((m) => m.path === item.path));
    if (!group) return [item];
    if (done.has(group)) return [];
    done.add(group);
    const visible = visibleMembers(group, items);
    if (visible.length < 2) return [item];
    const first = items.find((i) => i.path === visible[0].path)!;
    return [{ ...first, label: group.label, alsoActivePrefixes: visible.map((m) => m.path) }];
  });
}

/** The tabs to show on the page at `pathname`, or nothing when it is not one of a group's pages. */
export function tabsFor(items: NavItem[], groups: TabGroup[], pathname: string) {
  const group = groups.find((g) => g.members.some((m) => m.path === pathname));
  if (!group) return null;
  const tabs = visibleMembers(group, items);
  return tabs.length < 2 ? null : { label: group.label, tabs };
}
