# Autonomous progress checkpoint

Last updated: 2026-12-25

## Task
Make the exhibition floor plan an experience nobody else offers, built only from data we already store (rotated stall boxes, plan scale, aisles/entrances/pillars/stage, exhibitor logos, booking times, per-stall leads). Seven PRs, exhibitors first:

1. Living 3D hall for exhibitors (2D/3D switch on the exhibit page and the stall picker)
2. Stand in your stall: preview your own logo on a booth, visibility score, distances, neighbours
3. Walk the aisles: first-person walkthrough
4. Visitors: 3D on the event page + My route (pick exhibitors, shortest walk, fly-through, saved route)
5. Organizer 3D preview + sell-out time-lapse (downloadable video)
6. Live hall pulse: booths glow by lead scans during the event
7. Booth postcard: shareable "Find us at Hall X, Stall B14" image

## Done
| PR | State | What |
|----|-------|------|
| (this PR) | open | 1. 3D hall: three.js view behind a 2D/3D switch on the shared floor plan viewer, used by the exhibit page and the exhibitor stall picker |

## Decisions
- Plain three.js with named imports, no react-three-fiber: r3f imports the whole three namespace (860 KB chunk vs 497 KB for the engine alone).
- three.js is its own on-demand chunk in `dist/assets/3d/`, left out of the total-JS budget like the OCR engine in `assets/ocr`; it still has to pass the 1 MiB per-file cap. Our own 3D code (about 22 KB) is counted as before.
- 2D stays the default and the keyboard-accessible view; 3D is only offered where WebGL works, and has no rise animation under reduced motion.
- Colours come only from the theme tokens and the shared element classes, read from the stylesheet at runtime (follows brand and dark mode).
- A plan without a calibrated scale is sized from the stalls' written sizes, else a 3 m typical stall.
- A stall's open (front) side faces free floor, preferring an aisle; corner stalls open two sides, islands all four.

## Tests run
- Unit: `src/components/floorplan/three/*.test.ts`, `floorPlanView.test.ts` (39 floor plan tests); full `vitest run` 693 tests passed.
- Browser (headless Chromium with WebGL) on a real 127-stall published plan: 3D opens, booth click opens the stall details, search flies to the stall, dark mode repaints, picker colouring by type; no console errors.
- E2E added: `e2e/floor-plan.spec.ts` "the published plan opens as a 3D hall..." (skips where the browser has no WebGL).
- Bundle budget: PASS, 4.05 MiB counted.

## Not done / risks
- Text on name boards is small on very large plans until you zoom or search (by design: the overview shows the whole hall).
- PRs 2-7 not started.
