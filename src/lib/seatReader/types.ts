/** Lettering found on a seating plan: where its middle is, how tall it is and which way it runs. */
export interface PlanText {
  text: string;
  x: number;
  y: number;
  /** Height of the lettering, in the plan's own units. */
  size: number;
  /** Direction it is written in, in degrees; 0 is level. */
  angle?: number;
  /** Length of the lettering. */
  width?: number;
}

/** A seat-like shape found in a picture of a plan (a box, a dot, a circle). */
export interface PlanShape {
  x: number;
  y: number;
  size: number;
}

export interface FoundSeat {
  number: string;
  x: number;
  y: number;
}

export interface FoundRow {
  id: string;
  section: string;
  row: string;
  /** The row's name was printed on the plan; otherwise it was given by its place. */
  named: boolean;
  /** The seat numbers were printed on the plan; otherwise they were counted from the left. */
  numbered: boolean;
  /** Seats in the order they sit, one list for each stretch between two aisles. */
  parts: FoundSeat[][];
}

export interface FoundStage {
  /** The middle of the stage. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** The word was on the plan; otherwise the place is a guess in front of the first row. */
  found: boolean;
  label: string;
}

export interface FoundPlan {
  /** Size of the page or picture the places are measured in. */
  width: number;
  height: number;
  rows: FoundRow[];
  stage: FoundStage;
  /** Usual distance between two seats beside each other, and between two rows. */
  seatGap: number;
  rowGap: number;
  /** Numbers on the plan that did not fit into any row. */
  leftOver: number;
}

export const seatsIn = (row: FoundRow): number => row.parts.reduce((sum, part) => sum + part.length, 0);
export const seatTotal = (rows: FoundRow[]): number => rows.reduce((sum, row) => sum + seatsIn(row), 0);

/** Fewer seats than this is a legend or a table, not a hall. */
export const MIN_SEATS = 12;
