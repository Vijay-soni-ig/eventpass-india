# SEO implementation report

Date: 2026-12-17. Verified against the local dev stack. Production was not crawled.

## Already in place before this work (verified, not rebuilt)

- `robots.txt` served by the API and as a static file: all crawlers, private areas blocked, public pages open (the `/organizer$` rule keeps `/organizers` crawlable), sitemap directive.
- `sitemap.xml` generated from the database: marketing pages, search landing pages with upcoming events, published public events, public organizer profiles.
- Per-route title, description, canonical, robots and Open Graph via `SeoHead`; private routes default to `noindex,nofollow`; share-preview route for social crawlers.
- JSON-LD: Organization and WebSite (every page), Event with location (event pages), BreadcrumbList (discovery and landing), organizer and participant profile markup.
- A production verifier (`npm run seo:verify:production`) and a manual workflow.

## Changed in this work

| Change | Why | Evidence |
|---|---|---|
| Bare `/events` is `index,follow`; filtered, searched, sorted, past and paged variants stay `noindex,follow` (#1434) | The main discovery page was unindexable | Rendered robots checked in a browser |
| `/exhibitions` removed from the sitemap and the verifier (#1434) | Duplicate of `/events`, canonical elsewhere, noindex | SEO tests 24/24 |
| FAQPage JSON-LD on `/help` (9), `/organizers` (5), `/pricing` (8) | Answer-engine eligibility; built from the same items the page renders | Rendered JSON-LD counted in a browser; unit tests |

## Validation evidence

- 19 public routes rendered: every indexable page has a unique title, a 80-166 character description, one canonical on its own URL, `index,follow`, exactly one H1, valid JSON-LD. Private routes and the 404 page are `noindex,nofollow`.
- Event page: Event (with location), BreadcrumbList, Organization, WebSite; no images missing the alt attribute.

## Decisions

- **AEO**: FAQ markup only where the answers are visible text. No hidden or longer copy.
- **GEO / AIO**: the existing Organization and Event markup is the machine-readable entity layer. No `llms.txt` or special AI crawler rules were added: there is no evidence of a ranking benefit, and the `robots.txt` already lets standard crawlers read public pages while blocking private areas.
- **SXO / tracking**: the Google tag is installed (#1425). It loads for everyone; whether it needs a consent step is an open owner decision.

## Remaining

1. Real 404 status for unknown URLs (the SPA returns 200 with `noindex`); needs web-server or pre-render support.
2. Core Web Vitals and PageSpeed on the production URL: run `seo:verify:production` after deploy (local Lighthouse figures in the verifier's own tests are stubs).
3. Content depth for exhibitor-facing public pages and a blog/resources section: not built; it needs real written content.
4. Submit the sitemap in Search Console and use "Test installation" for the Google tag after deploy.
