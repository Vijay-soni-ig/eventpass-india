/** When to offer "Add to home screen". Pure rules, so they can be tested; the component only reads and writes storage. */

const STORAGE_KEY = "exhibittix.installPrompt";
export const DISMISS_MS = 30 * 24 * 60 * 60 * 1000;
/** Not on the very first visit: offer it once someone has come back. */
export const MIN_VISITS = 2;

export interface InstallState { visits: number; lastVisitDay: string; dismissedAt: number | null; installed: boolean }

export const EMPTY_STATE: InstallState = { visits: 0, lastVisitDay: "", dismissedAt: null, installed: false };

export function readState(): InstallState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...EMPTY_STATE };
    const parsed = JSON.parse(raw) as Partial<InstallState>;
    return {
      visits: typeof parsed.visits === "number" ? parsed.visits : 0,
      lastVisitDay: typeof parsed.lastVisitDay === "string" ? parsed.lastVisitDay : "",
      dismissedAt: typeof parsed.dismissedAt === "number" ? parsed.dismissedAt : null,
      installed: parsed.installed === true,
    };
  } catch {
    return { ...EMPTY_STATE };
  }
}

export function writeState(state: InstallState): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* storage blocked: the prompt just may repeat */ }
}

/** Counts one visit per calendar day. */
export function recordVisit(state: InstallState, day: string): InstallState {
  return state.lastVisitDay === day ? state : { ...state, visits: state.visits + 1, lastVisitDay: day };
}

export function shouldOffer(state: InstallState, now: number, standalone: boolean): boolean {
  if (standalone || state.installed) return false;
  if (state.visits < MIN_VISITS) return false;
  if (state.dismissedAt !== null && now - state.dismissedAt < DISMISS_MS) return false;
  return true;
}
