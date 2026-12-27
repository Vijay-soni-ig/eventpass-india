/**
 * Zooming a map or a picture inside a page with the mouse wheel or a trackpad pinch, without taking the page away from
 * someone who is only scrolling past: a scroll that began elsewhere goes on, and a map that is already seen whole lets go.
 */

/** Movement of the wheel in pixels: a line, and the most one event may count for. */
const LINE = 33;
const MOST = 120;
/** Without a scroll for this long, the next turn of the wheel is a new one. */
const REST_MS = 400;

let scrolledAt = -Infinity;
let watching = false;

/** True: dealt with. Null: all of it is seen already, so the page scrolls. False: whatever is inside deals with it. */
export type ZoomAnswer = boolean | null;

/** Calls `zoom` with how much nearer (above 1) or further away, and the place on the screen. Returns how to stop. */
export function listenForZoom(element: HTMLElement, zoom: (factor: number, clientX: number, clientY: number, pinch: boolean) => ZoomAnswer): () => void {
  if (!watching) {
    watching = true;
    window.addEventListener("wheel", (event) => { if (!event.defaultPrevented) scrolledAt = performance.now(); }, { passive: true });
  }
  const letPageScroll = (event: Event) => {
    scrolledAt = performance.now();
    event.stopPropagation();
  };
  const onWheel = (event: WheelEvent) => {
    // A trackpad pinch comes with ctrlKey, and would zoom the whole page.
    const pinch = event.ctrlKey;
    if (pinch) event.preventDefault();
    else if (performance.now() - scrolledAt < REST_MS) return letPageScroll(event);
    if (event.deltaY === 0 || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    const moved = Math.min(MOST, Math.max(-MOST, event.deltaY * (event.deltaMode ? LINE : 1)));
    const answer = zoom(Math.exp(-moved * (pinch ? 0.01 : 0.002)), event.clientX, event.clientY, false);
    if (answer) {
      event.preventDefault();
      event.stopPropagation();
    } else if (answer === null && !pinch) letPageScroll(event);
  };
  // Safari tells of a trackpad pinch in its own way. On a touch screen it does so too, next to the fingers themselves.
  let scale = 1;
  const onGesture = (event: Event) => {
    event.preventDefault();
    const now = event as MouseEvent & { scale: number };
    if (event.type === "gesturechange" && !navigator.maxTouchPoints) zoom(now.scale / scale, now.clientX, now.clientY, true);
    scale = now.scale;
  };
  const listeners = [["wheel", onWheel], ["gesturestart", onGesture], ["gesturechange", onGesture]] as Array<[string, EventListener]>;
  const how = { passive: false, capture: true };
  for (const [name, listener] of listeners) element.addEventListener(name, listener, how);
  return () => { for (const [name, listener] of listeners) element.removeEventListener(name, listener, how); };
}
