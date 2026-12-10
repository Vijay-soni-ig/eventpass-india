import { describe, expect, it } from "vitest";
import { LayoutDashboard } from "lucide-react";
import { groupNavItems, isNavItemActive } from "./navGroups";
import type { NavItem } from "@/components/dashboard/DashboardSidebar";

const item = (path: string, section?: string, extra: Partial<NavItem> = {}): NavItem => ({
  label: path,
  icon: LayoutDashboard,
  path,
  section,
  ...extra,
});

describe("groupNavItems", () => {
  it("keeps headless leading items in their own group and splits runs by section", () => {
    const groups = groupNavItems([item("/o"), item("/o/events", "Setup"), item("/o/stalls", "Setup"), item("/o/team", "Workspace")]);
    expect(groups.map((g) => [g.section, g.items.length])).toEqual([
      [undefined, 1],
      ["Setup", 2],
      ["Workspace", 1],
    ]);
  });
});

describe("isNavItemActive", () => {
  it("matches the home path only exactly", () => {
    expect(isNavItemActive(item("/o"), "/o", "/o")).toBe(true);
    expect(isNavItemActive(item("/o"), "/o/stalls", "/o")).toBe(false);
  });

  it("matches nested routes and extra prefixes, but not lookalike paths", () => {
    const events = item("/o/events", "Setup", { alsoActivePrefixes: ["/o/exhibitions"] });
    expect(isNavItemActive(events, "/o/events/123", "/o")).toBe(true);
    expect(isNavItemActive(events, "/o/exhibitions/9/floor-plan", "/o")).toBe(true);
    expect(isNavItemActive(events, "/o/events-archive", "/o")).toBe(false);
  });
});
