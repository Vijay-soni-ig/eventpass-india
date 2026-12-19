import { describe, expect, it } from "vitest";
import { leadDetailPath, leadQuery, leadStatusBadge, leadStatusLabel } from "./leadList";

describe("leadList", () => {
  it("colours lead statuses", () => {
    expect(leadStatusBadge("new")).toBe("open");
    expect(leadStatusBadge("qualified")).toBe("in_progress");
    expect(leadStatusBadge("converted")).toBe("approved");
    expect(leadStatusBadge("lost")).toBe("closed");
    expect(leadStatusLabel("negotiation")).toBe("Negotiation");
  });

  it("opens a lead's detail page", () => {
    expect(leadDetailPath({ id: "a" })).toBe("/organizer/leads/event/a");
  });

  it("only sends what narrows the list", () => {
    expect(leadQuery({ event: "all", view: "all", search: " " })).toBe("");
    expect(leadQuery({ event: "event:e1", view: "in_progress", search: "asha", page: 2 })).toBe("?event=event%3Ae1&view=in_progress&search=asha&page=2");
  });
});
