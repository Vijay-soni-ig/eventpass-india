# ExhibitTix Design System

The single source of truth for how every ExhibitTix screen looks and moves: public pages, visitor,
organizer, exhibitor and platform admin. It follows the ExhibitTix Brand Guidelines v1.0
(November 2026) and is enforced in code by `scripts/verify-design-tokens.mjs` (CI) and
`e2e/design-system.spec.ts` (browser).

**Where things live**

| What | File |
|---|---|
| Colour, shadow, gradient, motion, font tokens (light + dark) | `src/index.css` (`:root` and `.dark`) |
| Tailwind names for those tokens, type scale, motion utilities | `tailwind.config.ts` |
| Shared components | `src/components/ui/*` |
| Token guard and frozen legacy debt | `scripts/verify-design-tokens.mjs`, `scripts/design-token-baseline.json` |
| Current audit and migration status | `docs/design-system/DS-05_UI_CONSISTENCY_AUDIT.md` |

Rule zero: **never write a raw colour, font size, radius, shadow or duration in a component.**
Use a token. If the token you need does not exist, add it to `src/index.css` and this document first.

## 1. Colour

### Brand palette (brand guidelines, section 03)

| Brand name | HEX | Token | Use |
|---|---|---|---|
| ExhibitTix Navy | #09264D | `--brand-navy`, `--foreground` | Text, headings, sidebar, dark brand surfaces |
| Navy Deep | #071E40 | `--brand-navy-deep` | Darkest surfaces (footer, dark marketing sections) |
| ExhibitTix Blue | #0374F8 | `--brand-blue`, `--ring` | Large text, shapes, gradients, focus rings. **Not for body-size text** (4.3:1) |
| Royal (action blue) | #0264D4 | `--primary` | Primary buttons, links, active nav. Darkened for WCAG AA (5.6:1 on white) |
| Cyan | #0FB1EC | `--accent`, `--brand-cyan` | Highlights on dark, chart accents, tints. **Never text on light** (2.5:1) |
| White | #FCFCFD | `--background` | Page ground |
| Mist | #F2F6FB | `--muted` | Panels, table headers, subtle sections |
| Cloud | #DCE4EF | `--border`, `--secondary` | Borders, dividers, secondary buttons |
| Slate | #4B5D78 | `--muted-foreground` | Secondary text, captions (6.7:1) |

Proportion: White and Mist about 60%, Navy 25%, Blue 10%, Cyan 5%. Blue is the spark, keep it rare.

### Semantic status colours

Status colours never reuse the brand blue for meaning. Each has a fill token and a text-safe `-ink` token.

| Meaning | Fill / tint | Text on white or on its tint | Examples |
|---|---|---|---|
| Success | `success` | `success-ink` | paid, confirmed, verified, live, checked in |
| Warning / pending | `warning` | `warning-ink` | pending, reserved, payment pending, view-only notices |
| Error / destructive | `destructive` | `destructive-ink` | failed, cancelled, rejected, expired, overdue |
| Information | `info` | `info-ink` | open, available, approved (awaiting next step), notices |
| Neutral | `secondary` / `muted` | `secondary-foreground` / `muted-foreground` | draft, refunded, closed, inactive |

Tint recipe: `bg-<status>/10` or `/20`, `border-<status>/30`, `text-<status>-ink`. Never put
`text-primary`, `text-success` or `text-warning` (fill tokens) on a tint; use the `-ink` token.

### Allowed exceptions

Floor-plan stall and element colours (`src/components/floorplan/floorPlanElements.ts` and the
stall-state maps in the floor-plan components) are a data-visualisation palette that must stay
distinguishable on the canvas. They are frozen in the baseline and should move to a shared
floor-plan palette module, not to brand tokens.

### Dark mode

Every token has a `.dark` value. Components must not add `dark:` colour overrides; if something
looks wrong in dark mode, fix the token.

Text on fixed brand surfaces (`gradient-hero`, `bg-brand-navy`, `bg-brand-navy-deep`) uses
`text-on-brand` (`--on-brand`, white in both themes). Those surfaces stay navy in dark mode, while
`primary-foreground` and `card` turn navy there, so `text-primary-foreground` or `text-card` on a
brand surface is unreadable in dark mode. Keep `text-primary-foreground` for content on `bg-primary`.

## 2. Typography (brand guidelines, section 04)

- **Poppins** (`font-display`): headings, page titles, card titles. SemiBold (600) for headings,
  Medium (500) for subheads and labels. Do not use Bold (700) for headings.
- **Inter** (`font-body`, the default): all body and UI text. Regular 400, Medium 500 for emphasis.
- **Sentence case** for every heading, button and label ("Create event", not "Create Event").
  Short uppercase eyebrows with wide tracking are the only exception.

| Role | Class | Size / line height | Where |
|---|---|---|---|
| Display | `text-display` | 56 / 62 | Marketing hero H1 (desktop) |
| Heading 1 | `text-h1` | 40 / 46 | Marketing hero H1 on tablet, marketing section titles |
| Heading 2 | `text-h2` | 28 / 34 | Marketing section titles on phone, large in-page headings |
| Page title | `text-page-title` | 24 / 32 | H1 of every app screen (via `PageHeader`) |
| Section / card title | `text-lg font-semibold` or `text-base font-semibold` | 18 or 16 | H2/H3 inside app screens |
| Subhead | `text-subhead` | 18 / 26, 500 | Lead paragraphs, card subheads |
| Body | `text-base` (marketing) / `text-sm` (app) | 16 / 26, 14 / 20 | Copy |
| Caption | `text-caption` or `text-xs` | 13 / 18, 12 / 16 | Meta, helper text |

Nothing smaller than 12px (`text-xs`) for readable text. Keep paragraphs under ~70 characters wide
(`max-w-prose` / `max-w-2xl`).

## 3. Spacing and layout

Tailwind's 4px scale only. No arbitrary spacing values.

| Context | Rule |
|---|---|
| App page stack | `space-y-6` between page sections |
| Card padding | `p-4` compact, `p-6` default |
| Form field stack | `space-y-2` label to input, `space-y-4` between fields |
| Inline controls | `gap-2` (buttons), `gap-3` (filters) |
| Marketing sections | `section-padding` (`py-16 md:py-24`) inside `container` |
| Phone gutter | 16px (`px-4`) |

## 4. Radius

`--radius` is 10px. Use the scale, not arbitrary values.

| Class | Size | Use |
|---|---|---|
| `rounded-md` | 8px | Inputs inside dense tables, small controls |
| `rounded-lg` | 10px | Buttons, inputs, alerts, small cards |
| `rounded-xl` | 14px | Cards, panels, dialogs |
| `rounded-2xl` | 18px | Marketing feature cards and hero media only |
| `rounded-full` | pill | Badges, avatars, icon buttons in toolbars |

## 5. Elevation

Shadows are navy-tinted tokens (`--shadow-xs` … `--shadow-xl`), mapped to `shadow-xs|sm|md|lg|xl`.
Cards at rest: border + `shadow-sm` at most. `shadow-lg` and above are for overlays (dialogs,
popovers, sheets) and hover states on clickable marketing cards.

## 6. Motion

| Token | Value | Tailwind | Use |
|---|---|---|---|
| `--duration-fast` | 150ms | `duration-fast` | Hover, focus, colour changes |
| `--duration-base` | 200ms | `duration-base` | Toggles, menus, small movement |
| `--duration-slow` | 300ms | `duration-slow` | Page and panel entrance |
| `--ease-standard` | cubic-bezier(0.2, 0, 0, 1) | `ease-standard` | Everything entering or changing |
| `--ease-exit` | cubic-bezier(0.4, 0, 1, 1) | `ease-exit` | Elements leaving |

Rules:
- Dashboard route changes fade in once through `PageTransition` (in the shared dashboard shell).
  Pages must not add their own entrance animation (`animate-slide-up` etc.) on top.
- Movement is at most 8px. No infinite decorative animation. Spinners and skeleton shimmer are the
  only looping motion.
- `prefers-reduced-motion: reduce` disables animation and transitions globally (`src/index.css`)
  and `PageTransition` skips its entrance. Do not override this.
- Prefer transitioning specific properties (`transition-colors`, `transition-shadow`) over
  `transition-all`.

## 7. Components

Use these shared components. Do not rebuild them per page.

| Need | Component |
|---|---|
| App screen header (H1, description, actions, optional breadcrumb/eyebrow/back) | `PageHeader` (`ui/page-header`) |
| Buttons | `Button` variants: `default` (one primary action per area), `outline`, `secondary`, `ghost`, `destructive`, `link` |
| Status pill for any record state | `StatusBadge` (maps status to semantic colour) |
| Category / count / label pill | `Badge` (`default`, `secondary`, `outline`, `success`, `warning`, `info`, `accent`, `destructive`) |
| Inline notice | `Alert` variants `default`, `info`, `success`, `warning`, `destructive` |
| KPI tile | `StatCard` |
| Loading / empty / error | `LoadingState` or `Skeleton`, `EmptyState`, `ErrorState` |
| Data table that stacks on phones | `Table` + `data-stack` (`stack-table`) |
| Switch between views or filters of one list | `Tabs` with a `TabsContent` that wraps the list (so every tab controls a panel) |
| Form fields | `Input`, `Textarea`, `Select` (every `SelectTrigger` needs a visible `Label` with `id`, or an `aria-label`), `Checkbox`, `Switch` |
| Confirm a destructive action | `AlertDialog` (never `window.confirm`) |
| Toasts | `sonner` `toast.success / toast.error` |

## 8. Accessibility

- Normal text meets WCAG AA (4.5:1); use the `-ink` tokens and `muted-foreground` for secondary text.
- Every interactive control has an accessible name; icon-only buttons need `aria-label`.
- Focus is always visible (`--ring`).
- Touch targets are at least 44px on phones (the Button sizes already do this).

## 9. Adding to the system

1. Add or change the token in `src/index.css` (light and dark) and expose it in `tailwind.config.ts`.
2. Document it here.
3. If it replaces legacy usage, migrate the call sites and run
   `node scripts/verify-design-tokens.mjs --update` to lower the baseline.
4. Update `e2e/design-system.spec.ts` only when a canonical token value intentionally changes.

## 10. Keep it simple

Every screen is for someone in a hurry. Check a new or changed screen against these:

1. One filled blue button per screen: the thing most people came to do. Everyday extras are outlined, and anything used now and then goes in one "More actions" (`...`) menu. Cancel, archive and refund always sit in that menu and ask first.
2. A table row has at most one button and one `...` menu. On a phone, mark the menu button with `data-row-menu` so it sits in the card's corner.
3. Say a thing once. No status in words beside a badge that says it, no breadcrumb above tabs that say it.
4. Show what needs doing; fold what is finished or empty into one line.
5. Plain words, sentence case. Codes and ids go under "Details".
6. Dates read as words ("8 Mar 2027", "13–16 Feb 2027"), in date boxes too: always use `Input type="date"`.
7. Say an error once, where it happened, with the way out next to it.
8. Number boxes start empty with an example, not with a made-up value.
9. Public pages: one way to search and one way to buy on a screen. The event page has one booking card (a bar at the bottom on a phone); it has no button when there is nothing to buy. Below the banner the tickets come first, long parts show their first lines or rows with "Read more" or "See all", a section without content is left out, and a tab has the same name as its section (at most five, so they fit a phone).
10. A choice of a few things (a visit day, a number of seats) is a row of buttons, not a field to fill in.
11. "Log in", "Sign up" and "Log out", never "Sign in" or "Login" for the same thing.
12. Every page has the same header, with the one event search in it (on a phone, in a row under the logo). A page never adds a second search box for events.
13. The visitor side is the playful one: colour blocks (`tile-1` to `tile-6`, in order), the warm yellow (`sun`) for one or two things that should pop, friendly headings. These colours stay on the visitor side (home, events list, city and category pages, organizer and exhibitor pages), never in the organizer, exhibitor or admin screens. Every number, price, rating and quote on it is read from the database; a section without enough real content is not shown, and nothing is ever made up to fill a gap. Header links are "All events", "This weekend" and "Free"; categories are the tiles below the banner.
14. Events look the same everywhere a visitor sees them: one card (`EventTile`), five in a row on a computer, four on a small laptop, three on a tablet, one under the other on a phone (`EVENT_GRID`). A visitor page that needs an opening uses `PageBand`. A list of coming events is grouped by day.
15. Quick choices are chips in view; every other filter is in the one filter panel, never in a row of dropdowns.
16. Every email uses `server/src/lib/emailLayout.ts`: heading, message, the event it is about, one button that says where it leads.
