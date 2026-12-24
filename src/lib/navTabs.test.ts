import { describe, expect, it } from "vitest";
import type { NavItem } from "@/components/dashboard/DashboardSidebar";
import { groupNavByTabs, tabsFor, type TabGroup } from "./navTabs";

const icon = (() => null) as unknown as NavItem["icon"];
const item = (path: string): NavItem => ({ label: path, path, icon });
const groups: TabGroup[] = [{ label: "Area", members: [{ label: "One", path: "/one" }, { label: "Two", path: "/two" }] }];

describe("menu areas with tabs", () => {
  it("shows one item for an area and highlights it on every page of it", () => {
    const merged = groupNavByTabs([item("/home"), item("/one"), item("/two")], groups);
    expect(merged.map((i) => i.label)).toEqual(["/home", "Area"]);
    expect(merged[1]).toMatchObject({ path: "/one", alsoActivePrefixes: ["/one", "/two"] });
    expect(tabsFor([item("/one"), item("/two")], groups, "/two")?.tabs.map((t) => t.label)).toEqual(["One", "Two"]);
  });

  it("keeps a lone permitted page under its own name, without tabs", () => {
    expect(groupNavByTabs([item("/two")], groups)).toEqual([item("/two")]);
    expect(tabsFor([item("/two")], groups, "/two")).toBeNull();
  });
});
