/** How a scroll the page makes by itself should move: at once for people who asked their device for less motion. */
export const smoothScroll = (): ScrollBehavior => (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");
