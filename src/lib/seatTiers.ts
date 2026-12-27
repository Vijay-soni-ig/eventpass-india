/** One colour per ticket type on a hall map, dearest first. After six the colours come round again with a dashed edge. */
const TIERS = [
  { seat: "fill-tier-1/20 stroke-tier-1", dot: "border-tier-1 bg-tier-1/20" },
  { seat: "fill-tier-2/20 stroke-tier-2", dot: "border-tier-2 bg-tier-2/20" },
  { seat: "fill-tier-3/20 stroke-tier-3", dot: "border-tier-3 bg-tier-3/20" },
  { seat: "fill-tier-4/20 stroke-tier-4", dot: "border-tier-4 bg-tier-4/20" },
  { seat: "fill-tier-5/20 stroke-tier-5", dot: "border-tier-5 bg-tier-5/20" },
  { seat: "fill-tier-6/20 stroke-tier-6", dot: "border-tier-6 bg-tier-6/20" },
];

export interface SeatTier { seat: string; dot: string }

/** The colours of each ticket type, the same for the organizer and the buyer. */
export function seatTiers(types: Array<{ id: string; price: number | string }>): Map<string, SeatTier> {
  const ordered = [...types].sort((a, b) => Number(b.price) - Number(a.price) || a.id.localeCompare(b.id));
  return new Map(ordered.map(({ id }, index) => {
    const tier = TIERS[index % TIERS.length];
    return [id, index < TIERS.length ? tier : { seat: `${tier.seat} [stroke-dasharray:4_3]`, dot: `${tier.dot} border-dashed` }];
  }));
}
