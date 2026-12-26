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

/** What the walk analysis says about one hall, by stall id. */
export interface HallFacts {
  stalls: ReadonlyMap<string, StallInsight>;
  /** The plan marks no entrance, so the front of the hall was assumed. */
  assumedEntrance: boolean;
  /** The plan has a measured scale; without one distances are approximate. */
  measured: boolean;
}

/** Where a stall is. `percentile` is null in a hall with nothing to compare it with. */
type Position = Pick<StallInsight, "toEntrance" | "toFood" | "toStage" | "toRestroom"> & { percentile: number | null };

/** A stall that can be reserved now, with what the plan says about where it is (null when that is not known). */
export interface FinderCandidate {
  plan: PublicFloorPlan;
  stall: PublicStallSummary;
  insight: Position | null;
}

export interface FinderPick extends FinderCandidate {
  /** Why it is suggested, most important first. */
  reasons: string[];
  /** What it does less well among the things asked for. */
  drawbacks: string[];
}

const DISTANCE = { entrance: "toEntrance", food: "toFood", stage: "toStage", restroom: "toRestroom" } as const;
const MARKED = { entrance: "entrance", food: "food area", stage: "stage", restroom: "restrooms" } as const;
const PLACE = { entrance: "the entrance", food: "food", stage: "a stage", restroom: "restrooms" } as const;
type Place = keyof typeof DISTANCE;
const isPlace = (priority: FinderPriority): priority is Place => priority in DISTANCE;

const opensOnTwoSides = (stall: PublicStallSummary) => stall.stallType === "corner" || stall.stallType === "island" || !!stall.features?.includes("two_sides_open");

function positionOf(plan: PublicFloorPlan, stallId: string, facts: HallFacts | null): Position | null {
  const insight = facts?.stalls.get(stallId);
  if (!facts || !insight) return null;
  return { ...insight, percentile: plan.objects.length > 1 ? insight.percentile : null, toEntrance: facts.assumedEntrance ? null : insight.toEntrance };
}

export function finderCandidates(plan: PublicFloorPlan, facts: HallFacts | null): FinderCandidate[] {
  return plan.objects.flatMap(({ stall }) => (stall.status === "available" ? [{ plan, stall, insight: positionOf(plan, stall.id, facts) }] : []));
}

/** Only what makes a difference between these stalls: a place the plans do not have, or one price for all, is not offered. */
export function offeredPriorities(candidates: FinderCandidate[]): FinderPriority[] {
  return FINDER_PRIORITIES.filter((priority) => {
    if (isPlace(priority)) return candidates.some((c) => typeof c.insight?.[DISTANCE[priority]] === "number");
    if (priority === "busy") return candidates.some((c) => typeof c.insight?.percentile === "number");
    if (priority === "price") return new Set(candidates.map((c) => Number(c.stall.price))).size > 1;
    return candidates.some((c) => opensOnTwoSides(c.stall));
  });
}

const fits = ({ stall }: FinderCandidate, wish: FinderWish) =>
  (wish.maxPrice === null || Number(stall.price) <= wish.maxPrice) &&
  (wish.size === ALL_SIZES || sizeKey(stall.size) === sizeKey(wish.size)) &&
  wish.features.every((feature) => stall.features?.includes(feature));

interface Standing {
  /** 1 for the lowest value, 0 for the highest, by place in the order: one extreme value does not make the others alike. */
  score: number;
  /** Shares of the others that are lower and higher. */
  lower: number;
  higher: number;
}

function standings(values: number[]): (value: number) => Standing {
  const sorted = [...values].sort((a, b) => a - b);
  const first = new Map<number, number>();
  const last = new Map<number, number>();
  sorted.forEach((value, i) => {
    if (!first.has(value)) first.set(value, i);
    last.set(value, i);
  });
  const others = sorted.length - 1;
  return (value) => {
    if (others < 1) return { score: 1, lower: 0, higher: 0 };
    const lower = (first.get(value) ?? 0) / others;
    const higher = (others - (last.get(value) ?? others)) / others;
    return { score: (1 - lower + higher) / 2, lower, higher };
  };
}

/** "Most" of the other stalls that fit. */
const MOST = 0.6;
/** About a minute's walk: near, whatever the other stalls are like. */
const NEAR_METRES = 60;

/**
 * The stalls that fit the wish best, at most three. Budget, size and facilities must fit; the priorities count equally
 * and are compared with the other stalls that fit. A tie goes to the cheaper stall.
 */
export function findStalls(candidates: FinderCandidate[], wish: FinderWish): FinderPick[] {
  const fitting = candidates.filter((candidate) => fits(candidate, wish));
  if (fitting.length === 0) return [];
  const priceStanding = standings(fitting.map((c) => Number(c.stall.price)));
  // Rounded as they are said, so two stalls "35 m" away are equally near.
  const metresTo = (candidate: FinderCandidate, place: Place) => {
    const metres = candidate.insight?.[DISTANCE[place]];
    return typeof metres === "number" ? walkMetres(metres) : null;
  };
  const placeStanding = new Map(wish.priorities.filter(isPlace).map((place) => [place, standings(fitting.map((c) => metresTo(c, place)).filter((m) => m !== null))] as const));

  /** How well a stall does on one priority (0 to 1), and what to say about it. */
  const judge = (candidate: FinderCandidate, priority: FinderPriority): { score: number; reason?: string; drawback?: string } => {
    const { plan, stall, insight } = candidate;
    if (priority === "busy") {
      if (!insight) return { score: 0, drawback: "Passing visitors not known" };
      const { percentile } = insight;
      if (percentile === null) return { score: 0.5 };
      const score = percentile / 100;
      const compared = `more passing visitors than ${busierThan(percentile)}% of stalls in its hall`;
      if (percentile >= 50) return { score, reason: `M${compared.slice(1)}` };
      if (percentile >= 25) return { score, drawback: `Average spot: ${compared}` };
      return { score, drawback: percentile < 5 ? "One of the quietest spots in its hall" : `Quiet spot: ${compared}` };
    }
    if (priority === "price") {
      const { score, lower, higher } = priceStanding(Number(stall.price));
      if (lower === 0 && higher > 0) return { score, reason: "The lowest price that fits" };
      if (higher >= MOST) return { score, reason: "One of the lower prices" };
      return { score, drawback: lower >= MOST ? "One of the higher prices" : undefined };
    }
    if (priority === "corner") return opensOnTwoSides(stall) ? { score: 1, reason: "Open on two sides" } : { score: 0, drawback: "Not listed as open on two sides" };
    const metres = metresTo(candidate, priority);
    if (metres === null) {
      const marked = plan.elements?.some((element) => element.type === priority);
      return { score: 0, drawback: marked || !insight ? `Distance to ${PLACE[priority]} not known` : `No ${MARKED[priority]} marked in its hall` };
    }
    const { score, higher } = placeStanding.get(priority)!(metres);
    const distance = `${metres} m from ${PLACE[priority]}`;
    if (metres <= NEAR_METRES) return { score, reason: distance };
    return higher >= MOST ? { score, reason: `Nearer than most: ${distance}` } : { score, drawback: distance };
  };

  return fitting
    .map((candidate) => {
      const verdicts = wish.priorities.map((priority) => judge(candidate, priority));
      return { candidate, verdicts, score: verdicts.reduce((sum, verdict) => sum + verdict.score, 0) };
    })
    .sort((a, b) => b.score - a.score || Number(a.candidate.stall.price) - Number(b.candidate.stall.price) || (a.candidate.stall.code ?? "").localeCompare(b.candidate.stall.code ?? "", undefined, { numeric: true }))
    .slice(0, MAX_PICKS)
    .map(({ candidate, verdicts }) => {
      const { stall } = candidate;
      const said = (text: string | undefined): text is string => !!text;
      const reasons = [stall.heldForYou ? "The organizer is holding it for you" : undefined, ...verdicts.map((v) => v.reason)].filter(said);
      const left = wish.maxPrice === null ? 0 : wish.maxPrice - Number(stall.price);
      if (left > 0) reasons.push(`${formatPrice(left)} under your budget`);
      return { ...candidate, reasons, drawbacks: verdicts.map((v) => v.drawback).filter(said) };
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
