import { describe, expect, it } from "vitest";
import { eventWorkspacePath, getFirstEventGuide } from "./firstEventGuide";

describe("getFirstEventGuide", () => {
  it("starts a brand-new organizer at creating an event", () => {
    const steps = getFirstEventGuide({ firstEvent: null, hasPublished: false, hasVenue: false });
    expect(steps.map((step) => [step.key, step.done])).toEqual([["profile", true], ["venue", false], ["create", false], ["publish", false]]);
    expect(steps.find((step) => step.key === "create")?.to).toBe("/organizer/events/new");
  });

  it("points create and publish at the existing draft", () => {
    const steps = getFirstEventGuide({ firstEvent: { id: "e1", title: "Summit" }, hasPublished: false, hasVenue: true });
    const create = steps.find((step) => step.key === "create");
    expect(create?.done).toBe(true);
    expect(create?.description).toContain("Summit");
    expect(steps.find((step) => step.key === "publish")?.to).toBe("/organizer/events/e1");
  });
});

describe("eventWorkspacePath", () => {
  it("sends exhibitions to their own workspace", () => {
    expect(eventWorkspacePath({ id: "e1", exhibition: { id: "x1" } })).toBe("/organizer/exhibitions/x1/overview");
    expect(eventWorkspacePath({ id: "e1", exhibition: null })).toBe("/organizer/events/e1");
  });
});
