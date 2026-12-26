import { useMemo, useSyncExternalStore } from "react";

/**
 * A visitor's "My route" for one exhibition: the stalls they want to visit, kept in this browser. The visiting
 * order is worked out from the floor plan when it is shown, so only the chosen stalls are stored.
 */

const PREFIX = "myRoute:";
/** The stops already visited: kept on the phone in hand only, as that is the one being walked with. */
const VISITED_PREFIX = "myRouteVisited:";
/** The route as this device and the visitor's account last agreed on it. */
const SYNCED_PREFIX = "myRouteSynced:";
/** Enough for a full day at a show; stops anyone filling storage by accident. */
export const MAX_ROUTE_STOPS = 30;
const listeners = new Set<() => void>();

function readRaw(exhibitionId: string, prefix = PREFIX): string {
  try {
    return window.localStorage.getItem(prefix + exhibitionId) ?? "";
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

function store(key: string, stallIds: string[]) {
  try {
    if (stallIds.length === 0) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(stallIds));
  } catch {
    // Storage blocked (private mode): the route is simply not kept; nothing else breaks.
  }
}

export function writeRoute(exhibitionId: string, stallIds: string[]) {
  const next = [...new Set(stallIds)].slice(0, MAX_ROUTE_STOPS);
  store(PREFIX + exhibitionId, next);
  // A stop taken off the route and added again is one to visit again.
  store(VISITED_PREFIX + exhibitionId, readVisited(exhibitionId).filter((id) => next.includes(id)));
  listeners.forEach((listener) => listener());
}

export function readVisited(exhibitionId: string): string[] {
  return parseRoute(readRaw(exhibitionId, VISITED_PREFIX));
}

/** Ticks a stop of the route off, or puts it back to be visited. */
export function setVisited(exhibitionId: string, stallId: string, visited: boolean) {
  const others = readVisited(exhibitionId).filter((id) => id !== stallId);
  store(VISITED_PREFIX + exhibitionId, visited && readRoute(exhibitionId).includes(stallId) ? [...others, stallId] : others);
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

/** The stops of this visitor's route they have ticked off, updating like the route itself. */
export function useVisited(exhibitionId: string | null | undefined): string[] {
  const raw = useSyncExternalStore(subscribe, () => (exhibitionId ? readRaw(exhibitionId, VISITED_PREFIX) : ""), () => "");
  return useMemo(() => parseRoute(raw), [raw]);
}

/** The route this device and the account of this visitor last agreed on; empty when they never did. */
export function readSynced(exhibitionId: string, userId: string): string[] {
  try {
    const value = JSON.parse(readRaw(exhibitionId, SYNCED_PREFIX) || "null") as { userId?: unknown; stallIds?: unknown } | null;
    return value?.userId === userId ? parseRoute(JSON.stringify(value.stallIds)) : [];
  } catch {
    return [];
  }
}

export function writeSynced(exhibitionId: string, userId: string, stallIds: string[]) {
  try {
    window.localStorage.setItem(SYNCED_PREFIX + exhibitionId, JSON.stringify({ userId, stallIds }));
  } catch {
    // Storage blocked: routes are joined as if they never met.
  }
}

/**
 * Joins the route kept in this browser with the one saved to the visitor's account: the saved stops first, in their
 * order, then any stops added here that the account did not have yet. A stop both had when they last agreed
 * (`synced`) and one has dropped since, as while offline, stays off. Capped like any route.
 */
export function mergeRoutes(local: string[], saved: string[], synced: string[] = []): string[] {
  const dropped = new Set(synced.filter((id) => !local.includes(id) || !saved.includes(id)));
  return [...new Set([...saved, ...local])].filter((id) => !dropped.has(id)).slice(0, MAX_ROUTE_STOPS);
}
