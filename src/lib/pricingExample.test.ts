import { describe, expect, it } from "vitest";
import { EXAMPLE_EVENT, exampleSales, pricingExampleRows } from "./pricingExample";

describe("pricing example", () => {
  it("adds ticket and stall sales", () => {
    expect(exampleSales()).toBe(2000 * 500 + 100 * 15000);
    expect(exampleSales()).toBe(2_500_000);
  });
  it("compares commission rows with the Starter price", () => {
    const [five, ten, exhibittix] = pricingExampleRows();
    expect(five).toMatchObject({ fee: 125_000, kept: 2_375_000 });
    expect(ten).toMatchObject({ fee: 250_000, kept: 2_250_000 });
    expect(exhibittix).toMatchObject({ fee: EXAMPLE_EVENT.starterPlanPrice, kept: 2_500_000 - 14_999 });
  });
  it("keeps the example inside the Starter plan limits", () => {
    expect(EXAMPLE_EVENT.tickets).toBeLessThanOrEqual(2000);
    expect(EXAMPLE_EVENT.stalls).toBeLessThanOrEqual(100);
  });
});
