# Pre-rendering the public pages (plan)

Date: 2026-12-17. Status: plan only, nothing built. Goal: raise mobile Lighthouse above 90 (now 78-89) and give every crawler real HTML.

## Why mobile is slow
The app is a client-rendered single-page app. The browser downloads about 160 KB (gzip) of JavaScript before anything useful paints, then fetches API data. Desktop is 98-100 because it has the CPU for that; a mid-range phone does not. Smaller bundles helped (#1423) but cannot remove the render step.

## Options
| Option | Effect | Cost / risk |
|---|---|---|
| A. Pre-render the static marketing pages at build time (about, pricing, organizers, exhibitors, help, how-it-works, legal) with a headless browser, write each as `dist/<route>/index.html`, hydrate-less (React replaces it on load) | Real HTML and fast first paint for ~12 pages; no server change | Adds Chromium to the Docker build (about 400 MB, apt/network flakiness seen in CI); pages that read the API at render time (pricing plans) would freeze whatever the build saw |
| B. Pre-render on a schedule against the live API (job writes HTML for home, city pages, event pages to a cache folder nginx serves first) | Fresh data in the HTML for the pages that matter most (home, `/events/in/:city`, `/event/:id`) | A new moving part to run and monitor; needs staging first |
| C. Server-side rendering (Vite SSR or a framework move) | Best result everywhere | Large refactor of a 140-route app; not worth it before launch |

## Recommendation
Do **A** after launch is stable, then **B** for the home page, city pages and event pages only once the API is deployed and monitored. Do not do C now.

Already done that covers part of the gap without pre-rendering: crawlers and AI engines get a static event and city page from the API (`/share/event/:id`, `/share/landing`), non-JS readers get a text fallback, and unknown URLs return a real 404.

## Acceptance for A
- `npm run build` still works without Chromium (pre-render is a separate step run only in the Docker build and CI).
- Each pre-rendered page has one H1, the same title, description, canonical and JSON-LD as the live page.
- No private page (dashboards, account, auth) is pre-rendered.
- Lighthouse mobile on the production URL measured before and after with `scripts/lighthouse-baseline.mjs`.
