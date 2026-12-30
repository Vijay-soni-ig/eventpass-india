import { useSyncExternalStore } from "react";

/** The width at which pages show a second column (Tailwind's `lg`). */
const QUERY = "(min-width: 1024px)";

function subscribe(onChange: () => void) {
  const list = window.matchMedia(QUERY);
  list.addEventListener("change", onChange);
  return () => list.removeEventListener("change", onChange);
}

/** True on screens with room for a second column, for parts that move there instead of being drawn twice. */
export function useWideScreen() {
  return useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => true);
}
