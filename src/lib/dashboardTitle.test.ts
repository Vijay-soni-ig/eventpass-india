import { describe, expect, it } from "vitest";
import { dashboardPageTitle } from "./dashboardTitle";

const items = [
  { label: "Dashboard", path: "/organizer" },
  { label: "Events", path: "/organizer/events", alsoActivePrefixes: ["/organizer/event/"] },
  { label: "Payments", path: "/organizer/payments" },
];

describe("dashboardPageTitle", () => {
  it("names the screen after the most specific sidebar item", () => {
    expect(dashboardPageTitle("/organizer/payments", items, "ExhibitTix Organizer")).toBe("Payments | Organizer | ExhibitTix");
    expect(dashboardPageTitle("/organizer", items, "ExhibitTix Organizer")).toBe("Dashboard | Organizer | ExhibitTix");
  });

  it("uses the parent item for detail screens and extra prefixes", () => {
    expect(dashboardPageTitle("/organizer/events/abc/edit", items, "ExhibitTix Organizer")).toBe("Events | Organizer | ExhibitTix");
    expect(dashboardPageTitle("/organizer/event/abc", items, "ExhibitTix Organizer")).toBe("Events | Organizer | ExhibitTix");
  });

  it("does not match a path that only shares the start of a word", () => {
    expect(dashboardPageTitle("/organizer/paymentsx", items, "ExhibitTix Organizer")).toBe("Dashboard | Organizer | ExhibitTix");
    expect(dashboardPageTitle("/platform", items, "ExhibitTix Organizer")).toBeNull();
  });
});
