import { describe, expect, it } from "vitest";
import { Calendar } from "lucide-react";
import type { NavItem } from "@/components/dashboard/DashboardSidebar";
import { filterNavForEventKinds } from "./organizerNav";

const item = (path: string): NavItem => ({ label: path, icon: Calendar, path });
const items = [item("/organizer/events"), item("/organizer/exhibitors"), item("/organizer/stalls"), item("/organizer/venues")];
const paths = (list: NavItem[]) => list.map((i) => i.path);

describe("filterNavForEventKinds", () => {
  it("hides exhibitors and stalls when the organizer has no exhibition", () => {
    expect(paths(filterNavForEventKinds(items, false, "/organizer"))).toEqual(["/organizer/events", "/organizer/venues"]);
  });
  it("shows everything when there is an exhibition", () => {
    expect(filterNavForEventKinds(items, true, "/organizer")).toHaveLength(4);
  });
  it("shows everything while it is unknown", () => {
    expect(filterNavForEventKinds(items, undefined, "/organizer")).toHaveLength(4);
  });
  it("keeps the page being viewed in the menu", () => {
    expect(paths(filterNavForEventKinds(items, false, "/organizer/stalls"))).toContain("/organizer/stalls");
    expect(paths(filterNavForEventKinds(items, false, "/organizer/stalls"))).not.toContain("/organizer/exhibitors");
  });
});
