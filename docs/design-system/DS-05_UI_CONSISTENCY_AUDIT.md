# DS-05 UI Consistency Audit (December 2026)

## Scope and method

Goal: one design system applied across every persona. Audited `main` at `1d9c2c9`.

Evidence collected locally against the seeded CI database (same seed as Browser E2E):

- **69 routes**: 16 public, 5 signed-in visitor, 21 organizer, 14 exhibitor, 13 platform admin.
- Each route at **1440×900 and 390×844** (screenshots), plus **axe-core 4.10** (WCAG 2.0/2.1 A + AA)
  and a **computed-style census** of every visible element (font size, weight, family, colour,
  radius, shadow, button height, transition, animation) on desktop.
- Source scan of `src/` for raw palette colours, colour literals, arbitrary sizes and motion.

Result vocabulary follows `AI_WORKING_AGREEMENT.md` (PASS / PARTIAL PASS / FAIL).

## Baseline: what was already consistent (PASS)

- One dashboard shell (`components/dashboard/DashboardLayout`) for organizer, exhibitor and admin.
- Token foundation in `src/index.css` with dark mode; brand fonts Poppins + Inter resolve everywhere
  (census: only Inter, Poppins and a monospace for codes).
- Shared loading / empty / error states adopted widely (`LoadingState` 77 files, `EmptyState` 69,
  `ErrorState` 85). `StatusBadge` used in 41 files. Tables stack on phones (`data-stack`, 38 files).
- No horizontal overflow on any audited route at 390px.
- `prefers-reduced-motion` handled globally.

## Findings

| # | Area | Finding | Evidence | Priority | Fix |
|---|---|---|---|---|---|
| 1 | Docs | Design-system doc was stale: said Manrope headings and #0374F8 primary; code uses Poppins and the AA-darkened #0264D4 | `EXHIBITTIX_DESIGN_SYSTEM_V1.md` vs `src/index.css` | P1 | Rewritten (PR 1) |
| 2 | Tokens | No information status token; notices used raw `blue-50/blue-900`, `amber-50/amber-900` with `dark:` overrides | 6 files | P1 | `info`/`info-ink` added, notices moved to status tokens (PR 1) |
| 3 | Tokens | No motion tokens: 4 transition durations (150/200/300/500ms), entrance animations of 300-600ms with 24px travel, stagger up to 600ms | census `transition`, `index.css` | P2 | `--duration-fast/base/slow`, `--ease-standard/exit`; animations shortened to ≤300ms and ≤8px (PR 1) |
| 4 | Motion | Double entrance animation on every dashboard page (shell `PageTransition` + page-level `animate-slide-up` on ~60 pages). `PageTransition` also hid content for 150ms and re-faded on every parent re-render | `PageTransition.tsx`, 41 `slide-up` hits | P2 | `PageTransition` rewritten (no delay, route change only, reduced-motion aware); page-level entrance classes removed (PR 1) |
| 5 | Type | No shared type scale. 15 rendered font sizes, including 7, 8, 9, 10 and 11px text | census `fontSize` | P1 | Brand type scale added (`text-display/h1/h2/page-title/subhead/caption`); <12px text frozen and being removed |
| 6 | Type | Headings mix Bold (700) and SemiBold (600) and Title Case vs sentence case; brand says Poppins SemiBold, sentence case | 31 bold headings, public pages | P2 | Public pages PR |
| 7 | Layout | No shared page header: 71 dashboard H1s hand-written with drifting description size (`text-sm` vs base), spacing and action placement; admin shows breadcrumbs on some pages only | source scan, screenshots | P2 | `PageHeader` component (PR 1), adopted per persona PRs |
| 8 | Components | `Badge variant="success"` rendered brand blue, not green; `Badge variant="accent"` rendered cyan text on a light tint (2.5:1, fails AA) | `ui/badge.tsx` | P1 | Fixed (PR 1) |
| 9 | Components | Support ticket status pills reimplemented `StatusBadge` with raw palette colours; `StatusBadge` capitalised custom labels ("Waiting For You") | `CustomerSupport.tsx` | P2 | Uses `StatusBadge` + labels (PR 1) |
| 10 | Components | KPI tiles in three styles (admin `StatCard`, exhibitor analytics, exhibitor attendees large coloured tiles) | screenshots | P3 | Exhibitor PR |
| 11 | A11y | `button-name`: 62 `SelectTrigger`s with no accessible name (filter dropdowns on 19 audited pages) | axe | P1 | `aria-label`s added (PR 1) |
| 12 | A11y | `aria-valid-attr-value`: tab filters with no tab panel (Notifications, Gallery, hall tabs) | axe | P2 | Lists wrapped in `TabsContent` (PR 1) |
| 13 | A11y | `color-contrast`: role pills `text-primary` on `bg-primary/20`; attendee avatars; 9px `white/45` text on Organizers page; `text-primary/20` step numbers on How-it-works pages | axe | P1 | Role/avatar pills fixed (PR 1); public pages PR |
| 14 | Public | Three different hero patterns (centred gradient, left gradient, near-black `slate-950`), the dark sections use Tailwind `slate-950` instead of brand Navy Deep | screenshots, `Pricing.tsx`, `Organizers.tsx`, `OrganizerDemo.tsx` | P2 | Public pages PR |
| 15 | Public | 404 page has no header, footer or brand styling | screenshot | P3 | Public pages PR |
| 16 | Elevation | Tailwind default black shadows mixed with navy-tinted token shadows | census `shadow` | P3 | `shadow-sm/md/lg/xl` now map to the navy-tinted tokens (PR 1) |
| 17 | Floor plan | Stall state colours duplicated in four components with raw palette classes | 4 files | P3 | Frozen; move to one floor-plan palette module (follow-up, needs floor-plan e2e) |

## Guard

`scripts/verify-design-tokens.mjs` runs in CI (`npm run verify:tokens`). It fails a PR that adds a
raw Tailwind palette colour, a colour literal, text under 12px or an arbitrary/long duration in
`src/`. Existing debt is frozen per file in `scripts/design-token-baseline.json` and can only go down.
At PR 1: 21 files, 109 frozen uses (60 of them the floor-plan data palette).

## Status

| Batch | Scope | Status |
|---|---|---|
| PR 1 | Tokens, docs, guard, shared component fixes, axe fixes, motion | In review |
| PR 2 | Visitor and public pages: one `MarketingHero`, brand navy dark sections, sentence case, rebuilt 404 | Ready, waits on PR 1 |
| PR 3 | Organizer dashboard: `PageHeader` on 27 screens, sentence case | Ready, waits on PR 1 |
| PR 4 | Exhibitor portal: `PageHeader` on 20 screens, shared `StatCard` KPIs, sentence case | Ready, waits on PR 1 |
| PR 5 | Platform admin: `PageHeader` on 13 screens, breadcrumbs on every list page, sentence case | Ready, waits on PR 1 |

**Visual verification boundary:** screenshots were reviewed for the audited routes at two widths.
Dark mode, floor-plan interactions and every dialog were not screenshot-reviewed.

**Known follow-ups:** header profile-menu labels ("Saved Events", "Organizer Dashboard") are still Title Case and pinned by
`profile-menu.spec.ts`; floor-plan palette module (finding 17). `exhibitor-settings-actions`,
`exhibitor-onboarding-routing` and `exhibitor-stall-picker-recovery` specs fail on `main` too and are not in CI.
