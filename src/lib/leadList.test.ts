import { describe, expect, it } from "vitest";
import { leadDetailPath, leadQuery, leadStatusBadge, leadStatusLabel } from "./leadList";

describe("leadList", () => {
  it("colours lead statuses from both lead systems", () => {
    expect(leadStatusBadge("new")).toBe("open");
    expect(leadStatusBadge("qualified")).toBe("in_progress");
    expect(leadStatusBadge("converted")).toBe("approved");
    expect(leadStatusBadge("lost")).toBe("closed");
    expect(leadStatusLabel("negotiation")).toBe("Negotiation");
  });

  it("opens the right detail page for each kind of lead", () => {
    expect(leadDetailPath({ source: "event_lead", id: "a" })).toBe("/organizer/leads/event/a");
    expect(leadDetailPath({ source: "exhibition_lead", id: "b" })).toBe("/organizer/leads/b");
  });

  it("only sends what narrows the list", () => {
    expect(leadQuery({ event: "all", view: "all", search: " " })).toBe("");
    expect(leadQuery({ event: "event:e1", view: "in_progress", search: "asha", page: 2 })).toBe("?event=event%3Ae1&view=in_progress&search=asha&page=2");
  });
});
