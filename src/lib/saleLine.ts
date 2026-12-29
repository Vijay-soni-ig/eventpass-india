/** Where somebody is in the waiting line of a busy sale, as the server says it. */
export type SaleLineState =
  | { state: "none" }
  | { state: "early"; opensAt: string; joinFrom: string }
  | { state: "waiting"; opensAt: string | null; ahead: number; minutes: number | null; pollSeconds: number }
  | { state: "in"; until: string }
  | { state: "missed" }
  | { state: "sold_out" };

/** The server counts no further than this. */
const MOST_COUNTED = 2000;

/** True while they can't choose yet. */
export const mustWait = (line: SaleLineState | undefined): line is Extract<SaleLineState, { state: "early" | "waiting" | "missed" }> =>
  line?.state === "early" || line?.state === "waiting" || line?.state === "missed";

/** How long until the page asks again, or false when there is nothing to wait for. */
export function nextLook(line: SaleLineState, now = Date.now()): number | false {
  const until = (iso: string) => Math.max(1000, Date.parse(iso) - now + 1000);
  switch (line.state) {
    case "waiting": return line.pollSeconds * 1000;
    case "in": return until(line.until);
    case "early": return Math.min(until(line.joinFrom), 5 * 60_000);
    case "sold_out": return 20_000;
    default: return false;
  }
}

export function aheadText(ahead: number): string {
  if (ahead === 0) return "You're next";
  if (ahead > MOST_COUNTED) return `More than ${MOST_COUNTED.toLocaleString("en-IN")} people ahead of you`;
  return ahead === 1 ? "1 person ahead of you" : `${ahead.toLocaleString("en-IN")} people ahead of you`;
}
