import { describe, expect, it } from "vitest";
import { navForRole, platformNavItems } from "@/components/platform/layout/DashboardLayout";
import { groupNavItems } from "@/lib/navGroups";

describe("platform admin menu", () => {
  const groups = groupNavItems(platformNavItems);

  it("keeps Dashboard on its own above the headings and puts everything else under one", () => {
    expect(groups[0].section).toBeUndefined();
    expect(groups[0].items.map((i) => i.label)).toEqual(["Dashboard"]);
    expect(groups.slice(1).every((g) => Boolean(g.section))).toBe(true);
  });

  it("uses each heading once, so a group is never split in two", () => {
    const names = groups.map((g) => g.section).filter(Boolean);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(["People", "Events & content", "Money & plans", "Support & privacy", "System"]);
  });

  it("lists every screen exactly once", () => {
    const paths = platformNavItems.map((i) => i.path);
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths).toHaveLength(28);
  });

  it("keeps money and settings away from support staff, and admin tools away from finance staff", () => {
    const support = navForRole(platformNavItems, "support").map((i) => i.path);
    expect(support).not.toContain("/platform/payouts");
    expect(support).not.toContain("/platform/admins");
    expect(support).toContain("/platform/support");
    const finance = navForRole(platformNavItems, "finance").map((i) => i.path);
    expect(finance).toContain("/platform/money");
    expect(finance).not.toContain("/platform/support");
    expect(finance).not.toContain("/platform/settings");
    expect(navForRole(platformNavItems, "super_admin")).toHaveLength(platformNavItems.length);
  });
});
