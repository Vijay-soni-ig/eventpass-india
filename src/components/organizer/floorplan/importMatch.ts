/** A stall the exhibition already has, as the import needs to know it. */
export interface ExistingStall {
  /** Absent for a stall in another hall, which cannot be used here. */
  id?: string;
  code: string | null;
  /** On this plan, on no plan, or on another hall's plan. */
  place: "here" | "unplaced" | "elsewhere";
  /** The other hall's name, when `place` is "elsewhere". */
  hall?: string;
  /** Not on this draft, but on the plan visitors see now; still used when the file names it, never handed out to a box. */
  onLivePlan?: boolean;
}

/** What the import does with one detected stall. */
export type ImportAction =
  | { kind: "new" }
  /** An existing stall that is on no plan yet: put it here, keeping its price, type and bookings. */
  | { kind: "place"; stallId: string }
  /** Already on this plan: left alone, or moved to where the file shows it. */
  | { kind: "stay"; stallId: string }
  | { kind: "move"; stallId: string }
  /** The code belongs to a stall in another hall, so it cannot be used here. */
  | { kind: "elsewhere"; hall?: string };

const keyOf = (code: string) => code.trim().toLowerCase();

/** Existing stalls by code (case-insensitive, like the server). Should two share a code, one that can be used here wins. */
export function indexByCode(stalls: ExistingStall[]): Map<string, ExistingStall> {
  const rank = { here: 0, unplaced: 1, elsewhere: 2 };
  const byCode = new Map<string, ExistingStall>();
  for (const stall of stalls) {
    const key = keyOf(stall.code ?? "");
    const current = byCode.get(key);
    if (key && (!current || rank[stall.place] < rank[current.place])) byCode.set(key, stall);
  }
  return byCode;
}

export function actionFor(code: string, byCode: Map<string, ExistingStall>, moveExisting: boolean): ImportAction {
  const match = byCode.get(keyOf(code));
  if (!match) return { kind: "new" };
  if (match.place === "elsewhere" || !match.id) return { kind: "elsewhere", hall: match.hall };
  if (match.place === "unplaced") return { kind: "place", stallId: match.id };
  return { kind: moveExisting ? "move" : "stay", stallId: match.id };
}

export interface ImportCounts {
  create: number;
  place: number;
  move: number;
  stay: number;
}

export function countActions(actions: ImportAction[]): ImportCounts {
  const count = (kind: ImportAction["kind"]) => actions.filter((a) => a.kind === kind).length;
  return { create: count("new"), place: count("place"), move: count("move"), stay: count("stay") };
}

const stalls = (n: number) => `${n} ${n === 1 ? "stall" : "stalls"}`;

/** "Create 5 stalls", "Place 3 stalls", "Create 5, place 3, move 2". */
export function importButtonLabel({ create, place, move }: ImportCounts): string {
  const parts = [
    { verb: "create", n: create },
    { verb: "place", n: place },
    { verb: "move", n: move },
  ].filter((part) => part.n > 0);
  if (parts.length === 0) return "Create stalls";
  const text = parts.length === 1 ? `${parts[0].verb} ${stalls(parts[0].n)}` : parts.map((part) => `${part.verb} ${part.n}`).join(", ");
  return text[0].toUpperCase() + text.slice(1);
}

/** "5 stalls will be created", "5 stalls will be created, 3 placed and 2 moved". */
export function importSummary({ create, place, move }: ImportCounts): string {
  const parts = [
    { verb: "created", n: create },
    { verb: "placed", n: place },
    { verb: "moved", n: move },
  ].filter((part) => part.n > 0);
  if (parts.length === 0) return "No stalls will be created";
  const [first, ...rest] = parts;
  const tail = rest.map((part) => `${part.n} ${part.verb}`);
  return `${stalls(first.n)} will be ${first.verb}${tail.length === 2 ? `, ${tail[0]} and ${tail[1]}` : tail.length === 1 ? ` and ${tail[0]}` : ""}`;
}
