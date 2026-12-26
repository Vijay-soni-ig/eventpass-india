import type { PublicFloorPlan, PublicStallSummary } from "@/hooks/usePublicExhibitions";
import type { StallInsight } from "@/components/floorplan/walk/stallInsights";
import { ALL_SIZES, formatPrice, sizeKey } from "@/components/floorplan/floorPlanView";
import { busierThan, walkMetres } from "@/components/floorplan/walk/walkLabel";

/** What an exhibitor can ask for, in the order it is offered. */
export const FINDER_PRIORITIES = ["busy", "price", "corner", "entrance", "food", "stage", "restroom"] as const;
export type FinderPriority = (typeof FINDER_PRIORITIES)[number];

export const PRIORITY_LABELS: Record<FinderPriority, string> = {
  busy: "Many passing visitors",
  price: "Low price",
  corner: "Open on two sides",
  entrance: "Near the entrance",
  food: "Near food",
  stage: "Near a stage",
  restroom: "Near restrooms",
};

export const MAX_PRIORITIES = 3;
export const MAX_PICKS = 3;

export interface FinderWish {
  /** Null: any price. */
  maxPrice: number | null;
  /** A size label as organizers wrote it, or "all". */
  size: string;
  /** Facilities the stall must have. */
  features: string[];
  priorities: FinderPriority[];
}

export const DEFAULT_WISH: FinderWish = { maxPrice: null, size: ALL_SIZES, features: [], priorities: ["busy"] };

/** A stall that can be reserved now, with what the plan says about where it is (null when that is not known). */
export interface FinderCandidate {
  plan: PublicFloorPlan;
  stall: PublicStallSummary;
  insight: StallInsight | null;
}

export interface FinderPick extends FinderCandidate {
  /** Why it is suggested, most important first. */
  reasons: string[];
  /** What it does less well among the things asked for. */
  drawbacks: string[];
}

const DISTANCE = { entrance: "toEntrance", food: "toFood", stage: "toStage", restroom: "toRestroom" } as const;
const PLACE = { entrance: "the entrance", food: "food", stage: "a stage", restroom: "restrooms" } as const;
type Place = keyof typeof DISTANCE;
const isPlace = (priority: FinderPriority): priority is Place => priority in DISTANCE;

const opensOnTwoSides = (stall: PublicStallSummary) => stall.stallType === "corner" || stall.stallType === "island" || !!stall.features?.includes("two_sides_open");

export function finderCandidates(plan: PublicFloorPlan, insights: StallInsight[] | null): FinderCandidate[] {
  return plan.objects.flatMap((object, i) => (object.stall.status === "available" ? [{ plan, stall: object.stall, insight: insights?.[i] ?? null }] : []));
}

/** Only what makes a difference between these stalls: a place the plans do not have, or one price for all, is not offered. */
export function offeredPriorities(candidates: FinderCandidate[]): FinderPriority[] {
  return FINDER_PRIORITIES.filter((priority) => {
    if (isPlace(priority)) return candidates.some((c) => typeof c.insight?.[DISTANCE[priority]] === "number");
    if (priority === "busy") return candidates.some((c) => c.insight);
    if (priority === "price") return new Set(candidates.map((c) => Number(c.stall.price))).size > 1;
    return candidates.some((c) => opensOnTwoSides(c.stall));
  });
}

const fits = ({ stall }: FinderCandidate, wish: FinderWish) =>
  (wish.maxPrice === null || Number(stall.price) <= wish.maxPrice) &&
  (wish.size === ALL_SIZES || sizeKey(stall.size) === sizeKey(wish.size)) &&
  wish.features.every((feature) => stall.features?.includes(feature));

/** 1 for the lowest of the values, 0 for the highest; all the same counts as good. */
function lowIsGood(values: number[]): (value: number) => number {
  const min = Math.min(...values);
  const max = Math.max(...values);
  return (value) => (max > min ? 1 - (value - min) / (max - min) : 1);
}

const GOOD = 0.6;
const WEAK = 0.4;

/**
 * The stalls that fit the wish best, at most three. Budget, size and facilities must fit; the priorities count equally
 * and are compared with the other stalls that fit. A tie goes to the cheaper stall.
 */
export function findStalls(candidates: FinderCandidate[], wish: FinderWish): FinderPick[] {
  const fitting = candidates.filter((candidate) => fits(candidate, wish));
  if (fitting.length === 0) return [];
  const priceScore = lowIsGood(fitting.map((c) => Number(c.stall.price)));
  const lowest = Math.min(...fitting.map((c) => Number(c.stall.price)));
  const placeScore = new Map<Place, (metres: number) => number>();
  for (const priority of wish.priorities) {
    if (!isPlace(priority)) continue;
    const known = fitting.map((c) => c.insight?.[DISTANCE[priority]]).filter((m): m is number => typeof m === "number");
    if (known.length > 0) placeScore.set(priority, lowIsGood(known));
  }
  const scoreOf = ({ stall, insight }: FinderCandidate, priority: FinderPriority): number => {
    if (priority === "busy") return (insight?.percentile ?? 0) / 100;
    if (priority === "price") return priceScore(Number(stall.price));
    if (priority === "corner") return opensOnTwoSides(stall) ? 1 : 0;
    const metres = insight?.[DISTANCE[priority]];
    return typeof metres === "number" ? placeScore.get(priority)?.(metres) ?? 0 : 0;
  };

  return fitting
    .map((candidate) => ({ candidate, score: wish.priorities.reduce((sum, priority) => sum + scoreOf(candidate, priority), 0) }))
    .sort((a, b) => b.score - a.score || Number(a.candidate.stall.price) - Number(b.candidate.stall.price) || (a.candidate.stall.code ?? "").localeCompare(b.candidate.stall.code ?? "", undefined, { numeric: true }))
    .slice(0, MAX_PICKS)
    .map(({ candidate }) => {
      const { stall, insight } = candidate;
      const reasons: string[] = stall.heldForYou ? ["The organizer is holding it for you"] : [];
      const drawbacks: string[] = [];
      const price = Number(stall.price);
      for (const priority of wish.priorities) {
        const score = scoreOf(candidate, priority);
        if (priority === "busy") {
          if (!insight) continue;
          if (score > WEAK) reasons.push(`More passing visitors than ${busierThan(insight.percentile)}% of stalls in its hall`);
          else drawbacks.push(`Quieter spot: more passing visitors than ${busierThan(insight.percentile)}% of stalls in its hall`);
        } else if (priority === "price") {
          if (price === lowest) reasons.push("The lowest price that fits");
          else if (score >= GOOD) reasons.push("One of the lower prices");
          else if (score <= WEAK) drawbacks.push("One of the higher prices");
        } else if (priority === "corner") {
          if (score) reasons.push("Open on two sides");
          else drawbacks.push("Not listed as open on two sides");
        } else {
          const metres = insight?.[DISTANCE[priority]];
          if (typeof metres !== "number") continue;
          if (score > WEAK) reasons.push(`${walkMetres(metres)} m from ${PLACE[priority]}`);
          else drawbacks.push(`Further from ${PLACE[priority]}: ${walkMetres(metres)} m`);
        }
      }
      if (wish.maxPrice !== null && price < wish.maxPrice) reasons.push(`${formatPrice(wish.maxPrice - price)} under your budget`);
      return { ...candidate, reasons, drawbacks };
    });
}

/** Why nothing fits, naming the nearest thing that does. */
export function whyNothingFits(candidates: FinderCandidate[], wish: FinderWish): string {
  if (candidates.length === 0) return "No stalls are free right now.";
  const anyPrice = candidates.filter((candidate) => fits(candidate, { ...wish, maxPrice: null }));
  if (anyPrice.length > 0) return `Nothing fits that budget. The lowest price for what you need is ${formatPrice(Math.min(...anyPrice.map((c) => Number(c.stall.price))))}.`;
  if (candidates.some((candidate) => fits(candidate, { ...wish, maxPrice: null, features: [] }))) return `No free stall${wish.size === ALL_SIZES ? "" : " of that size"} has everything you need. Try fewer facilities.`;
  return "No free stall fits. Try another size or fewer facilities.";
}
