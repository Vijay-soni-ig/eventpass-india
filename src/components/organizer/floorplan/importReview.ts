/** One detected stall as the import review sees it. */
export interface ReviewRow {
  id: string;
  include: boolean;
  /** The code came from the plan itself (text in the file or numbers read from the picture), not an automatic S-001. */
  labelled: boolean;
  /** The code has a problem (empty, too long, used twice, already used). */
  hasIssue: boolean;
}

export interface ReviewSummary {
  /** Ticked stalls with a number from the plan and no problem. */
  ready: number;
  /** Ticked stalls with a problem the organizer must fix before creating. */
  problems: number;
  /** Ticked stalls named automatically; worth a look but allowed. */
  autoNamed: number;
  /** Stalls the organizer unticked (or that were unticked for looking unlike stalls). */
  unticked: number;
}

export function summarizeReview(rows: ReviewRow[]): ReviewSummary {
  const summary: ReviewSummary = { ready: 0, problems: 0, autoNamed: 0, unticked: 0 };
  for (const row of rows) {
    if (!row.include) summary.unticked += 1;
    else if (row.hasIssue) summary.problems += 1;
    else if (!row.labelled) summary.autoNamed += 1;
    else summary.ready += 1;
  }
  return summary;
}

/** Ids of the ticked stalls that deserve a second look: a problem, or a name the plan did not give. */
export function stallsToCheck(rows: ReviewRow[]): Set<string> {
  return new Set(rows.filter((r) => r.include && (r.hasIssue || !r.labelled)).map((r) => r.id));
}
