import { describe, expect, it } from "vitest";
import { getExhibitionReadiness } from "./PublishDialog";
import type { Exhibition } from "@/types/exhibitor";

const base = { name: "Expo", startDate: null, endDate: null, venue: null, city: null, description: null, coverImageUrl: null, refundPolicy: null } as unknown as Exhibition;

describe("getExhibitionReadiness", () => {
  it("flags every item for an empty draft", () => {
    expect(getExhibitionReadiness(base).every((item) => !item.done)).toBe(true);
  });

  it("marks a complete exhibition fully ready", () => {
    const ready = { ...base, startDate: "2026-01-01", endDate: "2026-01-02", venue: "Hall", city: "Pune", description: "d", coverImageUrl: "x", refundPolicy: "r", ticketTypes: [{ id: "t" }] } as unknown as Exhibition;
    expect(getExhibitionReadiness(ready).every((item) => item.done)).toBe(true);
  });
});
