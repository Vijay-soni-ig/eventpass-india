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
