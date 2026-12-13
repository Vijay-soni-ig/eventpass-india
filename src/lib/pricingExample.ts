/**
 * The worked example on the pricing page: what an organizer keeps from the same event under a commission model
 * and under ExhibitTix. The event sits inside the Starter plan's limits (3,000 attendees, 150 stalls), so the
 * ExhibitTix cost is the real Starter price. Illustration only: other platforms' rates differ, and payment
 * gateway fees are charged on every platform, so they are left out of both sides.
 */
export const EXAMPLE_EVENT = {
  tickets: 2000,
  ticketPrice: 500,
  stalls: 100,
  stallPrice: 15000,
  starterPlanPrice: 14999,
  commissionRates: [0.05, 0.1],
} as const;

export interface PricingExampleRow {
  label: string;
  /** Fee the organizer pays the platform, in rupees. */
  fee: number;
  /** What is left of the sales after that fee, in rupees. */
  kept: number;
}

export function exampleSales(event: typeof EXAMPLE_EVENT = EXAMPLE_EVENT): number {
  return event.tickets * event.ticketPrice + event.stalls * event.stallPrice;
}

export function pricingExampleRows(event: typeof EXAMPLE_EVENT = EXAMPLE_EVENT): PricingExampleRow[] {
  const sales = exampleSales(event);
  const commissionRows = event.commissionRates.map((rate) => {
    const fee = Math.round(sales * rate);
    return { label: `A platform that takes ${Math.round(rate * 100)}% of sales`, fee, kept: sales - fee };
  });
  return [...commissionRows, { label: "ExhibitTix Starter, 0% commission", fee: event.starterPlanPrice, kept: sales - event.starterPlanPrice }];
}
