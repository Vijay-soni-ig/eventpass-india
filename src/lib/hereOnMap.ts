import { useSyncExternalStore } from "react";

/**
 * Where a visitor said they are in an exhibition's halls (a stall or an entrance on the plan), from scanning a sign or
 * choosing it. Kept for this tab only: it is true for the visit under way, not for the next one.
 */
const PREFIX = "hereOnMap:";
const listeners = new Set<() => void>();
/** Also kept here, for browsers that block storage. */
const current = new Map<string, string>();

export function readHere(exhibitionId: string): string {
  const known = current.get(exhibitionId);
  if (known !== undefined) return known;
  try {
    return window.sessionStorage.getItem(PREFIX + exhibitionId) ?? "";
  } catch {
    return "";
  }
}

/** Remembers the place (its id on the plan), or forgets it when empty. */
export function writeHere(exhibitionId: string, placeId: string) {
  current.set(exhibitionId, placeId);
  try {
    if (placeId) window.sessionStorage.setItem(PREFIX + exhibitionId, placeId);
    else window.sessionStorage.removeItem(PREFIX + exhibitionId);
  } catch {
    // Storage blocked: it is only lost on reload.
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The id of the place the visitor said they are at, or "" when they have not. */
export function useHere(exhibitionId: string | null | undefined): string {
  return useSyncExternalStore(subscribe, () => (exhibitionId ? readHere(exhibitionId) : ""), () => "");
}
