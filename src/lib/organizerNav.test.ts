import { describe, expect, it } from "vitest";
import { Calendar } from "lucide-react";
import type { NavItem } from "@/components/dashboard/DashboardSidebar";
import { filterNavForEventKinds, mergeNavGroups } from "./organizerNav";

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

describe("mergeNavGroups", () => {
  const icons = { attendees: Calendar, promote: Calendar };
  const labelled = (path: string, label: string): NavItem => ({ label, icon: Calendar, path, section: "x" });
  it("replaces visitors, registrations and tickets with one Attendees item opening the first one", () => {
    const merged = mergeNavGroups(
      [labelled("/organizer/events", "Events"), labelled("/organizer/registrations", "Registrations"), labelled("/organizer/tickets", "Tickets"), labelled("/organizer/checkin", "Check-in")],
      icons,
    );
    expect(merged.map((i) => i.label)).toEqual(["Events", "Attendees", "Check-in"]);
    expect(merged[1].path).toBe("/organizer/registrations");
    expect(merged[1].alsoActivePrefixes).toEqual(["/organizer/registrations", "/organizer/tickets"]);
  });
  it("keeps a page's own name when it is the only one the person may open", () => {
    const merged = mergeNavGroups([labelled("/organizer/tickets", "Tickets")], icons);
    expect(merged.map((i) => i.label)).toEqual(["Tickets"]);
  });
  it("merges Marketing and Feature your event into Promote", () => {
    const merged = mergeNavGroups([labelled("/organizer/marketing", "Marketing"), labelled("/organizer/promotions", "Feature your event")], icons);
    expect(merged.map((i) => i.label)).toEqual(["Promote"]);
    expect(merged[0].path).toBe("/organizer/marketing");
  });
});
