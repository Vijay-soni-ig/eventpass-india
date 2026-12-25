/** "minQuantity or more tickets in one order, percentOff off". Mirrors server/src/lib/groupDiscounts.ts. */
export type GroupDiscountTier = { minQuantity: number; percentOff: number };

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** The best tier an order of `quantity` tickets reaches, or null. */
export function bestGroupTier(tiers: GroupDiscountTier[] | undefined, quantity: number): GroupDiscountTier | null {
  let best: GroupDiscountTier | null = null;
  for (const tier of tiers ?? []) {
    if (quantity >= tier.minQuantity && (!best || tier.minQuantity > best.minQuantity)) best = tier;
  }
  return best;
}

/** The next tier above the current quantity, for "Add 2 more tickets to save 10%". */
export function nextGroupTier(tiers: GroupDiscountTier[] | undefined, quantity: number): GroupDiscountTier | null {
  let next: GroupDiscountTier | null = null;
  for (const tier of tiers ?? []) {
    if (tier.minQuantity > quantity && (!next || tier.minQuantity < next.minQuantity)) next = tier;
  }
  return next;
}

/** Display estimate only: checkout recomputes the discount on the server. */
export function groupDiscountAmount(tier: GroupDiscountTier | null, subtotal: number): number {
  if (!tier || subtotal <= 0) return 0;
  return round2(Math.min(subtotal * (tier.percentOff / 100), subtotal));
}

export function formatPercent(value: number): string {
  return `${Number.isInteger(value) ? value : value.toFixed(2).replace(/0$/, "")}%`;
}

/** "Group discount (10% off 5+ tickets)" */
export function groupDiscountLabel(tier: GroupDiscountTier): string {
  return `Group discount (${formatPercent(tier.percentOff)} off ${tier.minQuantity}+ tickets)`;
}

/** One editable row of the organizer's group discount form. */
export type GroupTierRow = { minQuantity: string; percentOff: string };

/** Checks the rows the way the server does, so the organizer sees the problem before saving. */
export function buildGroupTiers(rows: GroupTierRow[]): { tiers: GroupDiscountTier[] } | { message: string } {
  const tiers: GroupDiscountTier[] = [];
  for (const row of rows) {
    const minQuantity = Number(row.minQuantity);
    const percentOff = Number(row.percentOff);
    if (!Number.isInteger(minQuantity) || minQuantity < 2 || minQuantity > 1000) return { message: "Tickets must be a whole number from 2 to 1000" };
    if (!Number.isFinite(percentOff) || percentOff < 1 || percentOff > 90) return { message: "The discount must be between 1% and 90%" };
    tiers.push({ minQuantity, percentOff: Math.round(percentOff * 100) / 100 });
  }
  const sorted = [...tiers].sort((a, b) => a.minQuantity - b.minQuantity);
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i].minQuantity === sorted[i - 1].minQuantity) return { message: "Each group size can appear only once" };
    if (sorted[i].percentOff <= sorted[i - 1].percentOff) return { message: "A bigger group must get a bigger discount" };
  }
  return { tiers: sorted };
}
