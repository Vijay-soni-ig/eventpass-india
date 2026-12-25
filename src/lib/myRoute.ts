import { useMemo, useSyncExternalStore } from "react";

/**
 * A visitor's "My route" for one exhibition: the stalls they want to visit, kept in this browser. The visiting
 * order is worked out from the floor plan when it is shown, so only the chosen stalls are stored.
 */

const PREFIX = "myRoute:";
/** Enough for a full day at a show; stops anyone filling storage by accident. */
export const MAX_ROUTE_STOPS = 30;
const listeners = new Set<() => void>();

function keyOf(exhibitionId: string) {
  return `${PREFIX}${exhibitionId}`;
}

function readRaw(exhibitionId: string): string {
  try {
    return window.localStorage.getItem(keyOf(exhibitionId)) ?? "";
  } catch {
    return "";
  }
}

export function parseRoute(raw: string): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return [...new Set(value.filter((v): v is string => typeof v === "string" && v.length > 0 && v.length <= 64))].slice(0, MAX_ROUTE_STOPS);
  } catch {
    return [];
  }
}

export function readRoute(exhibitionId: string): string[] {
  return parseRoute(readRaw(exhibitionId));
}

export function writeRoute(exhibitionId: string, stallIds: string[]) {
  const next = [...new Set(stallIds)].slice(0, MAX_ROUTE_STOPS);
  try {
    if (next.length === 0) window.localStorage.removeItem(keyOf(exhibitionId));
    else window.localStorage.setItem(keyOf(exhibitionId), JSON.stringify(next));
  } catch {
    // Storage blocked (private mode): the route is simply not kept; nothing else breaks.
  }
  listeners.forEach((listener) => listener());
}

/** Adds the stall, or takes it off the route when it is already on it. */
export function toggleRouteStop(exhibitionId: string, stallId: string) {
  const current = readRoute(exhibitionId);
  writeRoute(exhibitionId, current.includes(stallId) ? current.filter((id) => id !== stallId) : [...current, stallId]);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/** The stalls on this visitor's route for an exhibition, updating when it changes (in this tab or another). */
export function useMyRoute(exhibitionId: string | null | undefined): string[] {
  const raw = useSyncExternalStore(subscribe, () => (exhibitionId ? readRaw(exhibitionId) : ""), () => "");
  return useMemo(() => parseRoute(raw), [raw]);
}

/**
 * Joins the route kept in this browser with the one saved to the visitor's account: the saved stops first, in their
 * order, then any stops added here that the account did not have yet. Capped like any route.
 */
export function mergeRoutes(local: string[], saved: string[]): string[] {
  return [...new Set([...saved, ...local])].slice(0, MAX_ROUTE_STOPS);
}
