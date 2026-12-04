# Lighthouse baseline (redesign plan, PR 0)

Measured 2026-12-04 on `main` after PR #1140 plus this PR's fixes. Raw numbers: [`lighthouse-baseline.json`](./lighthouse-baseline.json).

## How to measure

```bash
npm run build
npx vite preview --host 127.0.0.1 --port 4173   # API on :4000 for the event page
node scripts/lighthouse-baseline.mjs --base http://127.0.0.1:4173 --event <published event id> --out docs/perf/lighthouse-baseline.json
```

Lighthouse 12.8.2 runs through `npx` with its default simulated throttling (mobile = Moto G Power on slow 4G; desktop preset). The numbers below were taken with the build served gzip-compressed, the way production nginx now serves it. Scores move by about ±3 points between runs, so compare against this table, not against a single earlier run.

## Results

| Page | Mobile perf | Desktop perf | A11y | Best practices | SEO | Mobile LCP |
|---|---|---|---|---|---|---|
| Home `/` | 85 | 99 | 100 | 100 | 100 | 3.7 s |
| Events `/events` | 83 | 99 | 100 | 100 | 69 * | 3.6 s |
| Event detail `/event/:id` | 78 | 98 | 100 | 100 | 100 | 4.7 s |
| Organizers `/organizers` | 88 | 100 | 100 | 100 | 100 | 3.4 s |
| Exhibitors `/exhibitors` | 88 | 99 | 100 | 100 | 100 | 3.4 s |
| Pricing `/pricing` | 87 | 99 | 100 | 100 | 100 | 3.5 s |
| Sign in `/auth` | 86 | 99 | 100 | 100 | 69 * | 3.6 s |
| How booking works | 89 | 100 | 98 | 100 | 100 | 3.3 s |

\* `noindex` on purpose: plain `/events` (only city/category landing URLs are indexable) and the sign-in page. Not a defect.

Desktop meets the 95+ target everywhere. **Mobile is 78 to 89, below the 90 target.**

## Fixed in this PR

| Fix | Effect |
|---|---|
| nginx `gzip on` for JS/CSS/JSON/SVG (the stock nginx image ships with gzip off) | Main bundle goes over the wire at about 157 KB instead of about 500 KB in production. Guarded by a backend test. |
| Homepage hero: 1920 px JPEG (164 KB) → WebP with `srcset` (25 KB at 960 px for phones, 66 KB at 1920 px) and explicit size | Home mobile 76 → 85 |
| Event card month label contrast (4.36:1 → about 5.3:1) | Home accessibility 96 → 100 |
| Section titles on event detail, exhibition detail and pricing are now `h2` (were `h3` straight after the `h1`) | Event detail and pricing accessibility 98 → 100 |

## Tried and rejected

Lazy-loading the four dashboard layouts cut the main chunk from 157 KB to 129 KB gzipped, but mobile scores dropped 5 to 8 points: public pages then waited on an extra shared chunk. Reverted.

## What stands between mobile and 90

All pages are a client-rendered SPA. Nothing paints until the 157 KB gzipped entry chunk is downloaded and run, which on simulated slow 4G puts LCP at 3.3 to 3.7 s by itself. Event detail also waits for its API call before the title (the LCP element) renders, so it is about 1 s slower still.

The remaining levers, by expected gain:

1. **Prerender the public pages** (home, marketing pages, event detail) to static HTML at build time or with SSR. This is the only change that removes the JS-before-paint floor. It is a bigger change, best done after launch (P2).
2. Split the entry chunk by what public pages actually need (move auth/query providers' heavy dependencies out). Needs a bundle analysis first. Plain route-level splitting is already in place (115 lazy routes).
3. Event detail: render the title and date from the list data or a `<link rel=preload>` of the event API call, so LCP doesn't wait for the API.

Re-run the script after each of these and update the table.
