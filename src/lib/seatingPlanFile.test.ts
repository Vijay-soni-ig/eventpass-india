import { describe, expect, it } from "vitest";
import { aspectProblem, seatingPlanProblem } from "./seatingPlanFile";

describe("a seating plan file", () => {
  it("is a picture or a PDF of a sensible size", () => {
    expect(seatingPlanProblem({ name: "hall.png", type: "image/png", size: 1000 })).toBeNull();
    // Some phones give a PDF no type.
    expect(seatingPlanProblem({ name: "Hall.PDF", type: "", size: 1000 })).toBeNull();
    expect(seatingPlanProblem({ name: "photo.jpg", type: "image/jpeg", size: 12 * 1024 * 1024 })).toBeNull();
    expect(seatingPlanProblem({ name: "hall.svg", type: "image/svg+xml", size: 1000 })).toMatch(/PNG, JPG/);
    expect(seatingPlanProblem({ name: "hall.png", type: "image/png", size: 0 })).toMatch(/empty/);
    expect(seatingPlanProblem({ name: "hall.pdf", type: "application/pdf", size: 40 * 1024 * 1024 })).toMatch(/too large/);
  });

  it("is not a strip", () => {
    expect(aspectProblem(1.4)).toBeNull();
    expect(aspectProblem(12)).toMatch(/narrow/);
    expect(aspectProblem(0.05)).toMatch(/narrow/);
    expect(aspectProblem(NaN)).toMatch(/narrow/);
  });
});
