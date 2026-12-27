import { smoothScroll } from "@/lib/smoothScroll";

/**
 * For the map while a StallDetailsCard is open. A phone held sideways has no height for a card under the map, so there
 * the map leaves room for it on the left (the card is 17rem wide then).
 */
export const BESIDE_MAP_ON_SHORT_SCREENS = "sideways:ml-[18rem]";

/** True when the card stands next to the map instead of lying over the bottom of the screen. */
const beside = (map: HTMLElement, card: HTMLElement) => card.getBoundingClientRect().left >= map.getBoundingClientRect().right;

/** Marks the drawn plan (2D or 3D) in the map, without the row of controls above it. */
export const PICTURE_ATTRIBUTE = "data-plan-picture";

/** The dialog or other box that scrolls the map; null when the page does. */
function scrollerOf(element: HTMLElement): HTMLElement | null {
  for (let box = element.parentElement; box; box = box.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight) return box === document.body ? null : box;
  }
  return null;
}

/**
 * Puts the map at the top of the screen, above a StallDetailsCard at the bottom; nothing moves when they stand side by
 * side. On a small phone the controls and the picture don't both fit above the card: then the middle of the picture,
 * where the chosen stall is, goes to the middle of the free space.
 */
export function bringMapUp(map: HTMLElement | null, card: HTMLElement | null) {
  if (!map || !card || beside(map, card)) return;
  const behavior = smoothScroll();
  const picture = map.querySelector<HTMLElement>(`[${PICTURE_ATTRIBUTE}]`)?.getBoundingClientRect();
  const scroller = scrollerOf(map);
  const top = (scroller?.getBoundingClientRect().top ?? 0) + (parseFloat(getComputedStyle(map).scrollMarginTop) || 0);
  const mapTop = map.getBoundingClientRect().top;
  const cardTop = (scroller?.getBoundingClientRect().bottom ?? window.innerHeight) - card.offsetHeight;
  const toPicture = picture && picture.height > 0 ? (picture.top + picture.bottom) / 2 - (top + cardTop) / 2 : 0;
  if (toPicture > mapTop - top) (scroller ?? window).scrollBy({ top: toPicture, behavior });
  else map.scrollIntoView?.({ block: "start", behavior });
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
  else map?.scrollIntoView?.({ block: "nearest", behavior: smoothScroll() });
}

/** Kept free around the stall when the page scrolls for it. */
const STALL_MARGIN = 12;
/** In 3D there is no element to measure: this much of the picture above and below the stall is kept in view. */
const STALL_REACH_3D = 60;

/** Marks the parts of the visitor's hall map that `keepStallClear` looks for. */
export const PLAN_ATTRIBUTE = "data-hall-plan";
export const VISITOR_CARD_ATTRIBUTE = "data-visitor-card";

/**
 * How far the page has to scroll so that the stall lies between the page's header and the details card. When both
 * cannot be had, the stall stays clear of the header.
 */
export function scrollForStall(stall: { top: number; bottom: number }, clear: { top: number; bottom: number }): number {
  const up = stall.bottom + STALL_MARGIN - clear.bottom;
  const down = stall.top - STALL_MARGIN - clear.top;
  return up > 0 ? Math.min(up, down) : Math.min(0, down);
}

/**
 * On the visitor's hall map the details stick to the bottom of the screen (or, without the height for that, stand below
 * the map). Scrolls the page only as far as needed to see the chosen stall and its details together. `pressedAt` is
 * where on the screen the 3D picture was pressed; without it the stall is in the middle, where the camera put it.
 * `from: "start"` begins with the map section at the top of the screen, for a stall asked for from elsewhere.
 */
export function keepStallClear(section: HTMLElement | null, { pressedAt, from = "here", behavior = smoothScroll() }: { pressedAt?: number; from?: "here" | "start"; behavior?: ScrollBehavior } = {}) {
  const plan = section?.querySelector<HTMLElement>(`[${PLAN_ATTRIBUTE}]`);
  const card = section?.querySelector<HTMLElement>(`[${VISITOR_CARD_ATTRIBUTE}]`);
  if (!section) return;
  const full = section.dataset.full === "true";
  if (!plan || !card) {
    if (from === "start" && !full) section.scrollIntoView?.({ block: "start", behavior });
    return;
  }
  const style = getComputedStyle(card);
  if (style.position !== "sticky") {
    card.scrollIntoView?.({ block: "nearest", behavior });
    return;
  }
  // In full screen the section itself scrolls, under its own row of controls.
  const headerBottom = full ? section.firstElementChild?.getBoundingClientRect().bottom ?? 0 : parseFloat(getComputedStyle(section).scrollMarginTop) || 0;
  const shift = from === "start" && !full ? section.getBoundingClientRect().top - headerBottom : 0;
  const box = plan.getBoundingClientRect();
  const chosen = plan.querySelector<HTMLElement>('[data-stall-id][aria-pressed="true"], [data-stage-id][aria-pressed="true"]')?.getBoundingClientRect();
  const middle = pressedAt ?? (box.top + box.bottom) / 2;
  const stall = chosen ?? { top: middle - STALL_REACH_3D, bottom: middle + STALL_REACH_3D };
  const cardTop = window.innerHeight - (parseFloat(style.bottom) || 0) - card.offsetHeight;
  const more = scrollForStall({ top: stall.top - shift, bottom: stall.bottom - shift }, { top: headerBottom, bottom: cardTop });
  if (Math.abs(shift + more) >= 1) (full ? section : window).scrollBy({ top: shift + more, behavior });
}

/** Smaller than this on screen, the stalls around it cannot be told apart by a finger. */
const FINGER_PX = 28;

/** True when a stall was tapped on a touch screen while the map was too far out for tapping: the map then moves in on it. */
export function tooSmallToTap(stall: HTMLElement): boolean {
  const { width, height } = stall.getBoundingClientRect();
  const size = Math.min(width, height);
  return size > 0 && size < FINGER_PX && !!window.matchMedia?.("(pointer: coarse)").matches;
}
