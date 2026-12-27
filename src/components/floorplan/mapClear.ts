/**
 * For the map while a StallDetailsCard is open. A phone held sideways has no height for a card under the map, so there
 * the map leaves room for it on the left (the card is 17rem wide then).
 */
export const BESIDE_MAP_ON_SHORT_SCREENS = "sideways:ml-[18rem]";

/** True when the card stands next to the map instead of lying over the bottom of the screen. */
const beside = (map: HTMLElement, card: HTMLElement) => card.getBoundingClientRect().left >= map.getBoundingClientRect().right;

/** Puts the map at the top of the screen, above a StallDetailsCard at the bottom; nothing moves when they stand side by side. */
export function bringMapUp(map: HTMLElement | null, card: HTMLElement | null) {
  if (map && card && !beside(map, card)) map.scrollIntoView?.({ block: "start", behavior: "smooth" });
}

/**
 * Moves the map up when the card that just opened lies over it. Call it once the card is drawn; give the map a scroll
 * margin for whatever is fixed at the top of the page.
 */
export function keepMapClear(map: HTMLElement | null, card: HTMLElement | null) {
  if (map && card && card.getBoundingClientRect().top < map.getBoundingClientRect().bottom) bringMapUp(map, card);
}

/** Brings the whole map into view for a stall asked for from outside it (a search, "Show my stall"), clear of the open card. */
export function showMap(map: HTMLElement | null, card: HTMLElement | null) {
  if (map && card && !beside(map, card)) bringMapUp(map, card);
  else map?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
}

/** Smaller than this on screen, the stalls around it cannot be told apart by a finger. */
const FINGER_PX = 28;

/** True when a stall was tapped on a touch screen while the map was too far out for tapping: the map then moves in on it. */
export function tooSmallToTap(stall: HTMLElement): boolean {
  const { width, height } = stall.getBoundingClientRect();
  const size = Math.min(width, height);
  return size > 0 && size < FINGER_PX && !!window.matchMedia?.("(pointer: coarse)").matches;
}
