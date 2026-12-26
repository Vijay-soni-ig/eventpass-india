import type { HallPlace } from "@/components/floorplan/hallPlaces";
import type { HallScene } from "@/components/floorplan/three/planToScene";
import { escapeHtml } from "@/lib/printFloorPlan";

/**
 * "You are here" signs to hang in the hall: each has a QR code that opens the visitor's hall map with them on it. Built
 * as a standalone page for the browser's Print dialog, like the printed floor plan.
 */
export interface HallSign {
  /** What the code holds: the place, and for anything but a stall the nearest stall, which outlives a new plan. */
  link: { here: string; near?: string };
  kind: "place" | "stall";
  title: string;
}

/** A sign for every place on the plan, in the order they are listed. */
export function hallSigns(places: HallPlace[], scene: HallScene): HallSign[] {
  return places.map((place) => {
    if ("booth" in place.spot) return { link: { here: place.id }, kind: "stall", title: `Stall ${place.number}` };
    const at = scene.elements[place.spot.element];
    let near: string | undefined;
    let nearest = Infinity;
    for (const booth of scene.booths) {
      const d = Math.hypot(booth.x - at.x, booth.z - at.z);
      if (d < nearest) [near, nearest] = [booth.stallId, d];
    }
    return { link: { here: place.id, ...(near ? { near } : {}) }, kind: "place", title: place.label };
  });
}

const STALLS_PER_PAGE = 6;

/** Large signs print one to a page, stall signs six. `codes` are the QR codes (SVG from our server), in the same order. */
export function buildSignsHtml(eventName: string, hallName: string, signs: HallSign[], codes: string[]): string {
  const sign = (s: HallSign, i: number) =>
    `<section class="${s.kind}"><p class="event">${escapeHtml(eventName)}</p><p class="you">You are here</p><h1>${escapeHtml(s.title)}</h1><p class="hall">${escapeHtml(hallName)}</p>${codes[i]}<p class="scan">Scan for the hall map and directions</p></section>`;
  // Pages are made here, not left to the browser, which splits long rows of cards unevenly.
  const large: string[] = [];
  const small: string[] = [];
  signs.forEach((s, i) => (s.kind === "place" ? large : small).push(sign(s, i)));
  const pages = [...large];
  for (let i = 0; i < small.length; i += STALLS_PER_PAGE) pages.push(small.slice(i, i + STALLS_PER_PAGE).join(""));
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(eventName)} hall signs</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: black; }
  p, h1 { margin: 0; overflow-wrap: anywhere; }
  .page { display: flex; flex-wrap: wrap; break-after: page; break-inside: avoid; }
  .page:last-child { break-after: auto; }
  section { text-align: center; }
  /* Long names are cut, so a sign always fits its page. */
  .event, h1, .hall { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
  .stall .event, .stall h1, .stall .hall { -webkit-line-clamp: 1; }
  svg { display: block; margin: 0 auto; }
  .place { width: 100%; padding-top: 14mm; }
  .place .event { font-size: 24px; }
  .place .you { font-size: 40px; font-weight: 700; margin-top: 10mm; }
  .place h1 { font-size: 64px; line-height: 1.1; margin: 2mm 0; }
  .place .hall { font-size: 24px; color: dimgray; }
  .place svg { width: 120mm; height: 120mm; margin: 8mm auto; }
  .place .scan { font-size: 28px; }
  .stall { width: 50%; height: 89mm; padding: 4mm; border: 1px dashed silver; }
  .stall .event, .stall .hall, .stall .scan { font-size: 12px; color: dimgray; }
  .stall .you { font-size: 14px; font-weight: 700; margin-top: 1mm; }
  .stall h1 { font-size: 24px; }
  .stall svg { width: 46mm; height: 46mm; margin: 1mm auto; }
  @media screen { body { padding: 16px; } }
</style>
</head>
<body>
${pages.map((page) => `<div class="page">${page}</div>`).join("\n")}
</body>
</html>`;
}
