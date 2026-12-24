import { describe, expect, it } from "vitest";
import { exhibitionNextSteps } from "./exhibitionNextSteps";

const clear = { toReview: 0, toAssign: 0, toPay: 0, ticketTypes: 2, stalls: 8, floorPlans: 1 };

describe("exhibitionNextSteps", () => {
  it("says nothing when nothing is waiting", () => {
    expect(exhibitionNextSteps("x", clear)).toEqual([]);
  });

  it("lists waiting exhibitors first, in the singular and plural", () => {
    const steps = exhibitionNextSteps("x", { ...clear, toReview: 1, toPay: 2 });
    expect(steps.map((step) => step.label)).toEqual(["1 application to review", "2 exhibitors have not paid yet"]);
    expect(steps[0].to).toBe("/organizer/exhibitions/x/applications");
  });

  it("asks for stalls before a floor plan, and ignores what is unknown", () => {
    expect(exhibitionNextSteps("x", { ...clear, stalls: 0, floorPlans: 0 }).map((step) => step.key)).toEqual(["stalls"]);
    expect(exhibitionNextSteps("x", { ...clear, ticketTypes: undefined, stalls: undefined, floorPlans: undefined })).toEqual([]);
  });
});
