import { describe, expect, it } from "vitest";
import { seatTiers } from "./seatTiers";

describe("seatTiers", () => {
  it("gives the dearest price the first colour, whatever order the types come in", () => {
    const tiers = seatTiers([{ id: "cheap", price: "100" }, { id: "dear", price: 2500 }]);
    expect(tiers.get("dear")?.seat).toContain("tier-1");
    expect(tiers.get("cheap")?.seat).toContain("tier-2");
  });
  it("never gives two of twelve prices the same look", () => {
    const tiers = seatTiers(Array.from({ length: 12 }, (_, i) => ({ id: String(i), price: i })));
    expect(new Set([...tiers.values()].map((tier) => tier.seat)).size).toBe(12);
  });
});
