/** Long enough for the sections above to load on a slow phone. */
const HOLD_MS = 6000;

/**
 * Keeps an element at the top of the screen while the rest of the page is still loading above it, for a link that opens
 * a page part-way down. Stops as soon as the person scrolls, taps or types, and by itself after a few seconds. Returns
 * the function that stops it. (Safari does not correct the scroll position itself.) `place` puts it there some other way.
 */
export function holdInView(id: string, place: (element: HTMLElement) => void = (element) => element.scrollIntoView({ block: "start" })): () => void {
  let height = document.body.offsetHeight;
  const observer = new ResizeObserver(() => {
    const next = document.body.offsetHeight;
    if (next === height) return;
    height = next;
    const element = document.getElementById(id);
    if (element) place(element);
  });
  const events = ["wheel", "touchmove", "keydown"] as const;
  const stop = () => {
    observer.disconnect();
    window.clearTimeout(timer);
    for (const name of events) window.removeEventListener(name, stop);
    window.removeEventListener("pointerdown", press);
  };
  // A press on the page itself takes over; answering the cookie notice on top of it does not.
  const press = (event: PointerEvent) => {
    if (event.target instanceof Element && event.target.closest("main")) stop();
  };
  const timer = window.setTimeout(stop, HOLD_MS);
  for (const name of events) window.addEventListener(name, stop, { passive: true });
  window.addEventListener("pointerdown", press);
  observer.observe(document.body);
  return stop;
}
