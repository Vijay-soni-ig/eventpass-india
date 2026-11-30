# Floor plan Phase 2: DXF / SVG import (design)

Status: **decided, building in phases (2a first).** Decisions are recorded at the end.

## Goal

An organizer with a CAD export (DXF) or a vector plan (SVG) uploads it and gets draft stalls, with codes read from the file's labels, instead of drawing each stall by hand. The organizer reviews and corrects the draft, then it goes through the same draft and publish path as every other plan.

## What already exists (and is reused unchanged)

- `POST …/floor-plan-layouts/:id/draw-stalls` creates stalls plus their map objects in one transaction. It already enforces: draft-only, plan version check, organizer stall limit, unique codes within the exhibition, `exhibition:update` + `stall:manage`, tenant 404, audit log. Import adds no new write path.
- Publish (`floorPlanPublish.ts`), concurrency and double-booking protection are untouched. A stall created by import is an ordinary `Stall` row.
- Backgrounds: PNG/JPG/WebP/PDF (PDF converted in the browser).

## Decision 1: where to parse. Proposal: in the browser

| | Browser (proposed) | Server |
|---|---|---|
| Untrusted-file risk | Parser runs in the organizer's own tab, in a Web Worker. No new server attack surface. | New parser on the API process handling untrusted CAD: CPU/memory DoS, parser bugs, needs a job queue and sandbox. |
| Consistency | Same approach as PDF upload. | New async job infrastructure. |
| Validation | The server still validates every stall through `draw-stalls`, so a malicious client gains nothing it couldn't do by hand. | Same. |
| Cost | Large files depend on the organizer's machine. Mitigated by size/entity caps. | Server CPU per import. |

The CAD file itself is **not uploaded or stored**; only the resulting stalls are sent. If the original must be kept for audit, that is a separate decision (it would need the upload allow-list, scan and tenant-scoped storage).

A server-side parser is only worth it for Phases 3-4 (image/OCR), where heavy native libraries are unavoidable. That job infrastructure is a separate design.

## Decision 2: formats

- **SVG**: parsed with `DOMParser` as `image/svg+xml`, which builds an inert document (no script execution). Only numeric geometry and text content are read. The raw SVG is never injected into the page DOM. Supported: `rect`, `polygon`, `polyline`, `path` (closed, with transforms resolved), `text`.
- **DXF**: text DXF parsed with `dxf-parser` (MIT, pure JS, lazy-loaded). Note it was last released in 2022: stable but unmaintained, so we pin the exact version and keep the adapter thin so it can be swapped. Supported: `LWPOLYLINE`/`POLYLINE` (closed), `LINE` loops are out of scope, `TEXT`/`MTEXT`, `INSERT` blocks (resolved one level deep).
- **DWG**: not supported (proprietary binary). The UI tells the organizer to export DXF. Binary DXF is also out of scope for the first cut.

## Pipeline

1. **Parse** (SVG on the main thread because `DOMParser` is not available in workers, kept safe by the size/element caps; DXF in a Web Worker since `dxf-parser` is pure JS): file to entities with layer, geometry and text. Caps: 10MB file, 50,000 entities, 15s timeout; exceeding any aborts with a clear message.
2. **Pick the stall layer** (DXF; SVG groups/ids if present): the single biggest accuracy lever. The organizer chooses which layer(s) hold stalls, with a live count. Default guess: the layer with the most closed rectangle-like shapes of similar size.
3. **Candidates**: closed shapes on those layers, reduced to a rotated rectangle (bounding box + rotation). Non-rectangular shapes use their bounding box and are flagged. Drop shapes below a minimum size and outer hall outlines (shape containing most others).
4. **Labels**: assign each text to the shape that contains its anchor point, else nearest within a tolerance. Unlabelled shapes get an auto-sequence code. Duplicate or clashing codes (within the file or against existing stalls) are flagged, never silently renamed.
5. **Fit to canvas**: uniform scale to the plan canvas, DXF Y-axis flipped, offset so everything is inside bounds. The scale used is shown, so a wrong-unit file is obvious.
6. **Review screen**: draft shapes drawn over the plan with accept/reject per shape and bulk actions; set default type, price and size label; edit a code inline; filter to "needs attention" (flagged, unlabelled, duplicate).
7. **Commit**: send accepted stalls to `draw-stalls`. Nothing exists as a live stall until this step, and the plan stays a draft until the organizer publishes.

## Open limit: more than 200 stalls

`draw-stalls` caps at 200 per request. Large halls exceed that. Two options:
- **(A, proposed)** raise the cap to 1000 on this route only. One request stays atomic (all-or-nothing). Single transaction of ~1000 inserts is fine for Postgres here, and the stall limit check still applies up front.
- (B) chunk into several requests. Simpler server-side but a failure mid-way leaves a partially imported plan, and each chunk needs the previous chunk's version.

## Security and tenancy

- No new endpoint, so no new tenant-isolation surface. Every stall goes through the existing authenticated, permission-checked route.
- Parser runs off the main thread with caps; SVG is never rendered as markup.
- Entitlement limits and unique codes are enforced by the server, not the review UI.

## Testing

- The geometry pipeline (candidate detection, label assignment, fitting, rotation) is written as pure functions so it can be unit-tested with fixture files (a clean DXF, a messy DXF, a real exported SVG, a hostile/huge file).
- **The frontend has no test runner today.** Proposal: add Vitest (dev dependency only) for these pure modules. Without it, the accuracy-critical logic would be verified only by manual browser checks.
- Backend: extend the `draw-stalls` tests for the raised cap and the 1000-stall atomicity case.
- Before committing to any accuracy claim, run against **10-20 real organizer plans** (as the original estimate also said).

## Phasing

- **2a**: SVG import + review screen + Vitest setup. Easiest format, proves the review UX.
- **2b**: DXF import (layer picker, blocks).
- **2c (optional)**: render the vector as the plan's background image so organizers see the original drawing under the stalls.

## Risks

- Real-world CAD is messy: stalls drawn as loose `LINE`s rather than closed polylines, multiple units, huge coordinate offsets, one layer for everything. The layer picker and review screen exist because of this; expect some plans to still need manual drawing (the Draw stall tool remains the fallback).
- `dxf-parser` is unmaintained; budget for a patch or replacement.

## Decisions (made 2026-11-30)

1. Parse in the browser (Web Worker). No server-side CAD parsing.
2. Raise the `draw-stalls` cap to 1000 (option A) so a large import stays one atomic request.
3. Add Vitest as a dev dependency for the pure geometry modules.
4. Build SVG first (2a), then DXF (2b). Re-order if real organizer DXF samples show DXF is what organizers actually have.
