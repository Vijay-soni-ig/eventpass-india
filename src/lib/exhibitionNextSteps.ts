export interface ExhibitionFacts {
  /** Applications waiting for approve or reject. */
  toReview: number;
  /** Approved exhibitors with no stall yet. */
  toAssign: number;
  /** Stalls held while the exhibitor pays. */
  toPay: number;
  /** Undefined means unknown, and nothing is said about it. */
  ticketTypes: number | undefined;
  stalls: number | undefined;
  floorPlans: number | undefined;
}

export interface NextStep {
  key: string;
  label: string;
  action: string;
  to: string;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The overview's "Needs your attention" lines, most urgent first. */
export function exhibitionNextSteps(exhibitionId: string, facts: ExhibitionFacts): NextStep[] {
  const base = `/organizer/exhibitions/${exhibitionId}`;
  const steps: NextStep[] = [];
  if (facts.toReview > 0) steps.push({ key: "review", label: `${plural(facts.toReview, "application", "applications")} to review`, action: "Review", to: `${base}/applications` });
  if (facts.toAssign > 0) steps.push({ key: "assign", label: `${plural(facts.toAssign, "exhibitor needs", "exhibitors need")} a stall`, action: "Assign", to: `${base}/floor-plan` });
  if (facts.toPay > 0) steps.push({ key: "pay", label: `${plural(facts.toPay, "exhibitor has", "exhibitors have")} not paid yet`, action: "See who", to: `${base}/exhibitors` });
  if (facts.ticketTypes === 0) steps.push({ key: "tickets", label: "No tickets yet, so visitors can't book", action: "Add tickets", to: `${base}/tickets` });
  if (facts.stalls === 0) steps.push({ key: "stalls", label: "No stalls yet, so exhibitors can't book", action: "Add stalls", to: `${base}/stalls` });
  else if (facts.floorPlans === 0) steps.push({ key: "floor-plan", label: "No floor plan for exhibitors to choose from", action: "Draw it", to: `${base}/floor-plan` });
  return steps;
}
