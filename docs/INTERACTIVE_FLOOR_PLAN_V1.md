# ExhibitTix — Interactive Floor Plan / Stall Map V1

Status: **V1 implemented — organizer editor, publish lifecycle, exhibitor map, and reservation integration are all functional and covered by regression tests.**
Branch: `feature/interactive-floor-plan`
Tracking issue: #27

This document reflects the current state of the branch as of the concurrency-hardening work in commit `37df356`. It supersedes the earlier "FP-01 BLOCKED" snapshot below, which described the state of the repository *before* FP-02 introduced the `FloorPlan`/`FloorPlanObject` models — that gap has since been closed.

> **Note (2026-11-30):** the Database model, API and Publish lifecycle sections below describe the original single-plan-per-exhibition design. Since then `ExhibitionHall` was added (`FloorPlan.hallId`; the publish lock and one-published-plan rule are now per hall), along with bulk object operations, plan elements, clone, undo/redo, Generate stalls and Draw stall. Treat `server/prisma/schema.prisma` and `server/src/routes/floorPlanLayout.ts` as the source of truth; `docs/product/FP-01_FLOOR_PLAN_SOURCE_AUDIT.md` has the hall-aware audit.

## Architecture (as built)

The FP-01 audit's architecture decision was implemented as proposed, without inventing a Venue/Hall hierarchy:

```text
Exhibition
  └── Stall                    ← commercial source of truth (unchanged)
        ├── price
        ├── status
        ├── reservation (reservedAt, 1h expiry)
        ├── booking
        └── payment

Exhibition
  └── FloorPlan                ← visual/publishing layer (FP-02+)
        └── FloorPlanObject
              └── stallId → existing Stall.id
```

`FloorPlan`/`FloorPlanObject` are presentation-only. They never hold price, ownership, or availability — those remain on `Stall`. Publishing a `FloorPlan` never mutates a `Stall` row.

## Database model

`server/prisma/schema.prisma`:

- `FloorPlan`: `id`, `exhibitionId` (FK, cascade delete), `name`, `status` (`draft|published|archived`), `version`, `backgroundUrl?`, `canvasWidth`, `canvasHeight`, `publishedAt?`, timestamps. Unique `(exhibitionId, name)`. Index `(exhibitionId, status)`.
- `FloorPlanObject`: `id`, `floorPlanId` (FK, cascade delete), `stallId` (FK → `Stall`, cascade delete), `x`/`y`/`width`/`height`, `rotation` (default 0), `zIndex` (default 0), `labelVisible` (default true), timestamps. Unique `(floorPlanId, stallId)` — a stall can only be mapped once per plan. Indexes on `floorPlanId` and `stallId`.
- **Cascade on stall deletion**: if a `Stall` is deleted, its `FloorPlanObject` rows are removed automatically by the FK — a floor plan can never reference a stall that no longer exists.
- **Single-published-plan invariant**: partial unique index `floor_plans_one_published_per_exhibition_idx ON floor_plans(exhibitionId) WHERE status = 'published'` (migration `20260916150000_floor_plan_single_published`) enforces at the database level that at most one plan per exhibition is published, as a backstop behind the application-level check.

Migrations: `20260912130000_floor_plan_foundation` (initial models), `20260916150000_floor_plan_single_published` (uniqueness invariant). `Stall.posX/posY/width/height` (legacy visual fields) have **not** been removed — no repository-wide audit has yet proven they're unused, so per the original migration rule they stay until that's done.

## API (`server/src/routes/floorPlanLayout.ts`, mounted under `requireAuth, requireOrganizerAccess`)

| Method | Path | Purpose |
|---|---|---|
| GET | `/:exhibitionId/floor-plan-layouts` | List plans (any status) for an exhibition |
| GET | `/:exhibitionId/floor-plan-layouts/:floorPlanId` | Get one plan + its objects |
| POST | `/:exhibitionId/floor-plan-layouts` | Create a draft plan (rejects duplicate name) |
| PATCH | `/:exhibitionId/floor-plan-layouts/:floorPlanId` | Update plan metadata; draft-only; re-validates existing objects still fit a resized canvas |
| POST | `/:exhibitionId/floor-plan-layouts/:floorPlanId/objects` | Map a stall onto the plan (draft-only, bounds-checked, stall must belong to the same exhibition, no duplicate mapping) |
| PATCH | `/:exhibitionId/floor-plan-layouts/:floorPlanId/objects/:objectId` | Update an object's geometry/zIndex/labelVisible/stallId (draft-only) |
| DELETE | `/:exhibitionId/floor-plan-layouts/:floorPlanId/objects/:objectId` | Remove an object (draft-only) |
| POST | `/:exhibitionId/floor-plan-layouts/:floorPlanId/publish` | Publish a draft (see Publish lifecycle below) |

Public/exhibitor read paths:

- `GET /api/exhibitions/:id/floor-plan` (`server/src/routes/public.ts`) — anonymous, published-plan-only, 404 if none published or the exhibition is private. Never includes buyer name/email.
- `GET /api/exhibitor/participations/:id/floor-plan` (`server/src/routes/exhibitorParticipations.ts`) — authenticated exhibitor's own view for their participation's exhibition, available at any participation lifecycle stage (not gated to `approved`), releases expired reservations before returning.

Tenant isolation: every route resolves the exhibition through `loadExhibition(exhibitionId, user, permission)`, which restricts to organizer IDs the caller actually has the given permission (`exhibition:view` for reads, `exhibition:update` for writes) on, and returns `404` (not `403`) on denial to avoid existence leaks. Covered by `phase28_floorPlanRegressions.test.ts`'s cross-organizer and scanner-role tests.

## Publish lifecycle

`draft → edit → validate → publish → published read → (republish supersedes) → archive`.

Publish (`server/src/lib/floorPlanPublish.ts`) validates: plan exists and is a draft, has ≥1 mapped object, every mapped stall still belongs to the exhibition, every object is within canvas bounds — then archives whichever plan was previously published (if any) and publishes the target plan, atomically.

**Concurrency**: two publish requests racing for the same exhibition are resolved deterministically via optimistic concurrency control — snapshot which plan (if any) is published, acquire a blocking exhibition-scoped Postgres advisory transaction lock (`pg_advisory_xact_lock`), re-read the snapshot; if it changed while waiting, the request is rejected with `409` ("Another floor plan was published concurrently"). If unchanged, the archive-and-publish proceeds normally — this is what allows a legitimate sequential republish (publish A, then later publish B) to keep working while a genuine concurrent double-publish always yields exactly one `200` and one `409`. The database unique index is a second, independent backstop for any path that bypasses the lock. No partial transaction state is possible — the whole operation runs inside one `prisma.$transaction`.

Every publish is audited (`floor_plan.published` event via `logAudit`).

## Organizer editor (`src/components/organizer/floorplan/FloorPlanEditor.tsx`)

- Loads the exhibition's floor plan(s) and lets the organizer create a draft, map existing `Stall` records onto it, drag/resize objects on a scaled canvas, nudge with arrow keys, rotate (numeric field), reorder stacking via **Bring to front / Send to back**, toggle **label visibility** per stall, delete an object, and publish.
- **Placing never creates a Stall.** `handleAddStall` only sends `{ stallId, x, y, width, height }` referencing an existing commercial stall. Stalls can also be *created from the editor* by two organizer-only paths (both need `exhibition:update` + `stall:manage`, are draft-only and version-checked, and enforce the organizer's stall entitlement limit and unique codes within the exhibition): **Generate stalls** (`POST …/generate-stalls`, a grid block) and **Draw stall** (`POST …/draw-stalls`, drag a rectangle on the plan, then enter code/type/price). Each creates the `Stall` rows and their `FloorPlanObject`s in one transaction. The floor plan is still a visual layer: price, status and booking stay on `Stall`.
- Editing is disabled once a plan is published (`canEdit && isDraft` gating throughout).
- A "Preview" tab reuses the read-only public component so organizers can see exactly what's published, with a banner when there are unpublished draft edits.
- Mobile: falls back to a list-form view instead of the drag canvas, with the same Bring to front / Send to back / label-visibility controls as desktop (no rotation field on mobile — position/size/stacking/label parity only).
- The legacy image-upload floor plan path (`Exhibition.floorPlanUrl`, in the same workspace page) still exists alongside the new editor, per the original migration rule that legacy fields/paths are only removed once proven unused repository-wide.
- **Backgrounds** can be PNG, JPG, WebP or PDF. A PDF is converted in the browser (`src/lib/pdfToImage.ts`, pdf.js, lazy-loaded): page 1 is rendered to an image (max 2400px, PNG or JPEG under the 5MB limit; PDFs over 20MB rejected) and uploaded through the normal image upload, so the server never parses a PDF.
- **Import from SVG / DXF** (`ImportVectorDialog`, `vectorImport/`): the file is parsed in the browser (SVG with an inert `DOMParser`, DXF with `dxf-parser` in a Web Worker; 10MB / 50,000-element caps; the file is not uploaded). Stall-shaped rectangles are detected (rotated ones, closed paths, loose `LINE`/`<line>` segments that form a four-sided box even when neighbouring stalls share walls, block inserts and arrays for DXF), labels become stall codes, the organizer picks the stall layer(s), reviews and fixes codes (and may enter the real shorter side of a typical stall, in metres, so every stall gets its own size label such as "3 x 4.5 m" worked out from the drawing), and the stalls are created through `POST …/draw-stalls` (up to 1000 per request, atomic). When the file states its units and the plan has no scale and no stalls yet, the same request also saves the plan's scale (Undo clears it again). A stall in the file whose code the exhibition already has is that stall, not a new one: on no plan yet it is placed (`placeExisting` in the same request, keeping price, type, size and bookings), on this plan it stays where it is unless the organizer ticks the option to move it, and in another hall the code is refused with that hall's name. Boxes without a number can first take the stalls that are on no plan. Undo takes placed stalls off the plan and moves the others back; it never deletes them. The preview (`ImportPreview`) zooms, colours the boxes by what happens to them, and a click on a box goes to its row in the list. Dragging over boxes (on touch screens after "Pick a group") selects a group that can be ticked or unticked, numbered in order from a first code, or given its own type and price (`ImportGroupBar`). DWG, binary DXF and open/curved-only outlines are not supported.
- **Detect from an image or PDF** (same dialog, `vectorImport/rasterDetect.ts`): for clean line-art plans the browser thresholds the image (Otsu), seals hairline gaps, finds enclosed paper regions and keeps stall-sized rectangular ones (upright or rotated), skipping the hall outline and aisles. The printed stall numbers are then read automatically in the browser (Tesseract; for a PDF drawing without text it is a button), boxes unlike the numbered stalls are unticked, and stalls without a readable number are numbered automatically. Stalls are placed where they sit in the image, so they line up when the same image is the plan background; a checkbox on the review screen (off by default, 5MB limit) uploads the picture as the background in the same step. Photographs, shaded or decorative plans and outlines with large gaps find little or nothing; everything goes through the review screen and Draw stall remains the fallback.
- **Halls:** an exhibition can have several halls, each with its own draft and published plan; a stall sits in at most one hall's plan.

## Exhibitor-facing map

Two distinct read surfaces, intentionally not merged (different actions):

- **`src/components/PublishedFloorPlan.tsx`** — public/pre-application view (`ExhibitionDetail.tsx`). Selecting an available stall shows an "Apply to Exhibit" CTA — it starts the *application* flow, not a reservation, matching the apply → approve → select product design.
- **`src/components/exhibitor/FloorPlanStallPicker.tsx`** — the actual reservation picker, shown to an *approved* exhibitor in `MyParticipations.tsx`. Selecting a stall calls `useSelectStall()` → `POST /api/exhibitor/participations/:id/stall`, the same endpoint used by the non-map selection flow. No separate reservation logic exists in the floor-plan UI; the backend's conditional-update claim is the sole concurrency guard. Payment continues through the existing `POST /:id/payment` checkout flow, unchanged.
- Both components scale the canvas responsively via `ResizeObserver` and render real `<button>` stall tiles with `aria-label` (stall code/type/status/price) and `aria-pressed` for the selected state.

## Testing status

Backend (`server/tests`, run via `npm test` / `npx tsx --test --import ./tests/testSetup.ts --test-concurrency=1 tests/*.test.ts`):

- `phase27_floorPlanFoundation.test.ts` — CRUD + atomic publish, cross-exhibition stall rejection.
- `phase28_floorPlanRegressions.test.ts` — bounds validation, duplicate-mapping rejection, empty-plan publish rejection, sequential republish archiving the prior plan, draft-only edit enforcement, tenant isolation (404 not 403), public endpoint shape/visibility, scanner-role rejection.
- `phase29_floorPlanBookingIntegration.test.ts` — floor-plan view reflects real stall state after reservation/payment, concurrent reservation still yields exactly one winner, unapproved exhibitor can view but not reserve, cross-business access rejected, failed payment leaves stall reserved not available, paid stall shows sold.
- `phase29_floorPlanPublishConcurrency.test.ts` — concurrent publish yields exactly one `200` and one `409`, exactly one plan ends up published. (Races the publish function directly via `Promise.all`, not over HTTP — see the in-file comment: two `fetch()` calls do not reliably produce genuine server-side overlap due to connection/round-trip jitter, which made an earlier HTTP-based version of this test flaky independent of the underlying fix.)

All 20 floor-plan-specific tests pass as of this update, verified locally against a real Postgres 16 database (`npx tsx --test --import ./tests/testSetup.ts --test-concurrency=1 tests/phase27_floorPlanFoundation.test.ts tests/phase28_floorPlanRegressions.test.ts tests/phase29_floorPlanBookingIntegration.test.ts tests/phase29_floorPlanPublishConcurrency.test.ts`). Full backend suite (391 tests across the whole repo) verified separately with 2 pre-existing, unrelated failures caused by a Windows/git-bash test-file-glob-ordering quirk (`phase26_6AuthSessionHardening.test.ts`, `pr01SecurityHardening.test.ts` — both throw `JWT_SECRET is not set` when run without an earlier file having imported `dotenv/config` first); this reproduces identically on an unmodified `main` checkout and is not related to the floor-plan feature.

Frontend: `npx tsc --noEmit` (clean) and `npm run build` (clean, production build succeeds) verified. No dedicated frontend unit/component tests exist for the floor-plan editor or exhibitor map components — this project has no frontend test runner configured at all (Vitest/Jest/RTL are not present in `package.json`), so frontend behavior is verified via TypeScript, build, and manual/E2E-adjacent backend integration tests only.

A live browser-automation QA pass was run against real dev servers and a real database (see Manual QA pass below) covering create/map/drag/stacking/label-toggle/publish on the organizer side and select/reserve on the exhibitor side. **NOT TESTED**: payment completion driven through the browser (hands off to a checkout/payment-provider flow, not exercised interactively — covered only by backend integration tests), a screen-reader pass (aria attributes were verified structurally and via the accessibility tree, not with an actual screen reader), and drag/resize/rotate specifically via touch input on a real mobile device (mobile viewport rendering and mobile-editor controls were verified; touch gesture behavior was not, since the automation drives a headless Chromium mouse, not a touch pointer).

## Known limitations

- `Stall.posX/posY/width/height` legacy fields still exist on the schema and are still read by the older grid-view fallback (`StallFloorPlan.tsx`, shown when no `FloorPlan` has been published yet, or via the "list view" toggle on `ExhibitionDetail.tsx`). This is intentional per the original migration rule, not an oversight.
- No dedicated automated E2E (browser-automation) test suite exists in this repository for any feature, floor plan included; "end-to-end" verification below means real HTTP integration tests against a real database, plus a one-off manual browser-automation QA pass (see Testing status), not a suite that runs in CI.
- Rapidly adding two stalls to a draft plan (clicking "Add" twice before the first mutation's data refetch completes) can compute the same default `(x, y)` position for both, visually overlapping them on the canvas. Not a data-integrity issue — each is still a distinct, correctly-mapped `FloorPlanObject`, and dragging either apart resolves it. Found during manual QA; not fixed in this pass since it's cosmetic-only and outside the scope of what was asked.

## Manual QA pass (browser-automation, live dev servers)

A real browser session (headless, driving the actual dev server + Postgres, not a mock) was used to walk both the organizer and exhibitor flows end to end, seeding data via the real API and interacting with the real UI. This found and fixed two genuine defects that no prior test had caught:

- **Public floor-plan map was silently broken for every anonymous visitor.** `usePublicFloorPlan` called `/api/exhibitions/:id/floor-plan` (an organizer-authenticated route, mounted with `requireAuth` applied to every request regardless of which specific route matches) instead of the actual public route, `/api/public/exhibitions/:id/floor-plan`. The mismatch produced a 401 that React Query silently swallowed — the "Exhibitor Stall Layout" section on the public exhibition page simply never rendered, with no visible error. No existing test caught this because the backend integration tests correctly call the real public route directly; only a browser-driven request through the frontend's own hook exercises the URL the hook actually constructs. Fixed by correcting the URL. Verified live: the section now renders and correctly reflects live stall status (e.g. "Available (1) / Reserved (1)").
- **Stall accessible names showed the literal string "null"** (e.g. `aria-label="Stall e82f85, null, available, ₹7,500"`) whenever a stall's `stallType` was unset — a common case, since `stallType` is optional in the schema. Fixed by filtering absent parts out of the label instead of interpolating them unconditionally, in both `PublishedFloorPlan.tsx` and `FloorPlanStallPicker.tsx`.

Confirmed working end to end via this same session: draft creation, stall mapping, drag, Bring to front / Send to back (desktop and mobile), label-visibility toggle (desktop and mobile), publish, the exhibitor "Select a Stall" dialog's loading state, real stall reservation via the actual endpoint (participation moved from "approved" to showing "Proceed to Payment"), and no horizontal overflow at a 390px mobile viewport on either the organizer editor or the public map. Payment completion itself was not driven through the browser in this pass (it hands off to a checkout/payment-provider flow) — that step remains covered only by the backend integration tests (`phase29_floorPlanBookingIntegration.test.ts`).

## FP-01 → V1 history (superseded)

The sections below are preserved for history; they described the state of the repository **before** FP-02 closed the architecture gap they identify. They no longer reflect current status.

<details>
<summary>Original FP-01 audit (superseded)</summary>

Status at the time: **FP-01 BLOCKED — architecture foundation gap identified**

FP-01 source-level audit found that the production schema had `Exhibition` → `Stall` but no `FloorPlan`/`FloorPlanObject` models; the floor-plan UI stored visual coordinates directly on `Stall` and used an image URL on `Exhibition`. The architecture decision made at that time — build `FloorPlan` + `FloorPlanObject` against the existing `Exhibition` → `Stall` relationship, deferring any Venue/Hall hierarchy — is exactly what was implemented in FP-02 onward, and is documented as the current architecture above.

</details>
