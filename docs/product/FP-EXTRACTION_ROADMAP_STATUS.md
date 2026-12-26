# Floor plan extraction: roadmap status

Last updated 2026-12-05. Tracks the four-phase plan for turning uploaded floor plans into selectable, bookable stalls against what is built. Design detail for Phase 2 is in `FP-PHASE2_VECTOR_IMPORT_DESIGN.md`; how the feature behaves is in `../INTERACTIVE_FLOOR_PLAN_V1.md`.

## Principles that held throughout

- Extraction only ever produces a **draft**. Every path ends in the same `POST …/draw-stalls` route (draft-only, plan version check, entitlement limit, unique codes, `exhibition:update` + `stall:manage`, tenant 404, audit log). Nothing is live until the organizer publishes through the unchanged publish path.
- A selectable shape is a real `Stall` row; double-booking protection stays in the backend and database.
- **All parsing and detection runs in the browser.** The server never parses an untrusted PDF, CAD file or image beyond the existing upload checks, and plan files used for import are not uploaded. This replaced the original "async job on the server" idea and removed the need for a job queue, sandbox or malware surface for Phases 1-3.

## Status by phase

| Phase | Planned | State | PRs |
|---|---|---|---|
| 1 | Image/PDF as background, draw/snap/label tools that create real stalls | Done | Draw stall #1053, PDF backgrounds #1054, size labels from one measurement #1063, import reachable on phones #1064 |
| 2 | DXF/SVG import into draft stalls | Done (ASCII DXF and SVG) | SVG #1057, DXF #1058, loose lines → stalls #1059, hardening #1061, e2e coverage #1062 |
| 3 | Image/PDF auto-detect with review screen | Done for clean line-art and colour-block plans | Raster detection #1060 |
| 3b | OCR of printed stall numbers | Done (opt-in, in the browser); not yet measured on real organizer plans | see below |
| 4 | Vision-AI assist and tuning on real plans | **Not started**, blocked (below) | - |

### What each phase includes now

- **Draw stall**: drag a rectangle, enter code/type/price, the stall and its map shape are created in one transaction; next code suggested; type/size/price carried over.
- **Import plan file** (SVG, DXF, PNG, JPG, WebP, PDF): layer picker, shape detection (rotated, path-based, block inserts and arrays for DXF, loose lines that close into boxes even with shared walls), label-to-code matching, review screen with code validation (duplicates, existing codes, empty, too long), optional real-size labels from one measurement, up to 1000 stalls per atomic request.
- **Raster detection**: Otsu threshold, hairline gap sealing, enclosed-region labelling, rectangle test (upright or rotated), plus a second pass for stalls drawn as solid colour blocks. Thin strips (walls, gaps between hatch lines) are rejected. Stalls land where they sit in the image so they line up with the same image used as the plan background. Codes are auto-numbered.
- Safety caps: 10MB files, 50,000 elements, 5,000 stall-like shapes, 5,000 loops, 60-megapixel images, 15s DXF worker timeout.

### OCR (stall numbers from images/PDFs)

- Runs **by itself** when a plan image (or scanned PDF) is imported, since 2026-12-26; for a PDF drawing without readable text it is a "Read stall numbers" button. Measured on the 14 counted plans: 49% off without reading, 5% with it. Runs Tesseract (WebAssembly, `tesseract.js` 7 + `@tesseract.js-data/eng` best_int) **in the browser**; the plan never leaves the device. Code, core and language data are lazy chunks served from the app's own origin (language file keeps its name under `assets/ocr/`), so the main bundle is unchanged. First use downloads about 7 MB.
- **Per-stall reading**, not whole-page: each detected stall is cut out, straightened, polarity-normalised (white-on-colour reads like black-on-white), cropped to the lettering and rescaled to a standard text height, then read as a single line restricted to `A-Z 0-9 - / .`. Failed reads are retried at other text heights and, for tall stalls, turned a quarter. Empty stalls are skipped.
- **Repair**: the numbering style the confident reads agree on (e.g. `A-99`, `999`) is used to fix look-alike mistakes (O/0, I/1, S/5, B/8...); low-confidence reads are dropped and those stalls get the usual automatic number. Everything still goes through the review screen.
- Also fixed: letter counters (inside A, 0, 8) were detected as tiny "stalls"; regions 8x smaller than the typical stall are now dropped.
- Needs `'wasm-unsafe-eval'` in the CSP `script-src` (nginx-security-headers.conf); nothing broader.
- Not done: other languages/scripts (English digits and Latin letters only), rotated (non-quarter) lettering, numbers printed outside the stall box.

## Decisions made along the way

1. Browser-side parsing for everything (above).
2. `draw-stalls` cap raised from 200 to 1000 so a hall import stays one all-or-nothing request.
3. Vitest + jsdom added (frontend had no unit test runner) with a CI step. Vitest 3.2.7 with `tinypool` overridden to 2.2.0: vitest 2.x and an unpatched tinypool fail the repository's audit gate; vitest 4.1.12 is audit-clean but fails to collect tests on Node 25 locally, so the override was the working combination. Revisit when moving to vitest 4+ on all supported Node versions.
4. `dxf-parser` 1.1.2 pinned (MIT, pure JS, unmaintained since 2022) behind a thin adapter so it can be replaced.
5. An independent code review of the import code found real issues (loop explosion on crossing lines, quadratic scans, a stale-file race, non-finite coordinates); all were fixed with regression tests in #1061.

## Not done, and why

| Item | Why it is not done | What unblocks it |
|---|---|---|
| **Accuracy on real plans** | Nothing here has been run on real organizer files, only synthetic fixtures and small test plans. The original estimate said to test 10-20 real plans before promising anything; that still stands. | 10-20 real plans (DXF, SVG, PDF, images) from organizers, ideally with the expected stall count. A small measurement script can then report detected vs expected. |
| **Accuracy of OCR on real plans** | Built and checked on synthetic plans only (47 of 48 numbers right, 1 left to automatic numbering; outlined, digit, lettered and white-on-colour styles). Real organizer plans (stylised fonts, tiny numbers, vertical text, low-resolution scans) are untested. | The same 10-20 real plans as above. |
| **Phase 4 vision-AI assist** | Sends the organizer's plan to an external model: needs a provider and cost decision, an API key, and a privacy position (plans leave the system). Also needs real plans to tune against. | Product decision on provider/cost/privacy, plus samples. |
| **DWG, binary DXF** | Proprietary/binary formats; the UI asks the organizer to export ASCII DXF or SVG. | Only if organizers actually only have DWG (then a server-side converter is a separate security design). |
| **Curved/arc-only stalls, non-rectangular outlines** | Curves are approximated by their end points and non-rectangles fall back to their bounding box (flagged in the review screen). | Evidence from real plans that it matters. |
| **Storing a real plan scale (metres per unit) on the plan** | Needs a schema migration. Size labels from one measurement cover the visible need without it. | A product need beyond size labels (e.g. area-based pricing). |
| **Undoing an import** | Done (see below): an Undo button on the success message for 15 seconds, enforced on the server. | None. |

## Known limitations of the import (also shown in the UI)

- Detection works best on clean line drawings with closed stall outlines. Photographs, shaded/decorative plans, plans with large gaps in outlines, and scanned plans will find little or nothing; the message points to Draw stall or SVG/DXF.
- Measured on 48 real-world plan images (not organizer originals): colour-block stalls are now found, but hatched stalls, very small dense stalls and touching same-colour stalls (merged into one block) are still missed or merged. Rotated colour-block stalls are not detected. Treat the result as a starting draft to review.
- Only exact four-line loops are assembled from loose lines; a wall split into collinear pieces is not joined.
- Blocks are resolved up to four levels deep (a hall of booth blocks works); deeper nesting is skipped. SOLID and 3DFACE faces count as stalls, and ATTRIB block attributes are read as stall numbers.
- Stalls are placed over the whole plan canvas. The preview draws the stalls already on the plan and warns how many of the new ones would overlap them; the new stalls are selected after creation so the group can be dragged aside. They are not moved clear automatically.

## How to continue

1. Collect real organizer plans and measure (this decides whether OCR or Phase 4 is worth building).
2. If images dominate, build OCR behind a lazy-loaded option; if DXF/SVG dominate, invest in the parsers' edge cases first.
3. Revisit vitest 4+ once the supported Node versions are settled.

## Real-plan check, 2026-12-10 (34 exhibition and venue plan images)

Measured with `tools/floorplan-eval` (see its README). All files were PNG/JPG; no real DXF, SVG or PDF plans yet.

- Clean plans with large printed numbers read well: roughly 40 of 41, 41 of 46 and 82 of 108 stalls numbered correctly on the three best plans. Small images (under about 800px wide) have lettering too small to read, and fewer than a quarter of stalls got a number there.
- The detector also boxes things that are not stalls on busy plans: round tables and chairs, rooms, legend icons, the building outline. On one plan with about 30 real stalls it found 105 shapes.
- Two changes reduce that (this PR): shapes nested inside a larger stall-sized box are dropped (the chair inside a table box), and once numbers are read, unnumbered shapes more than 5x bigger or smaller than the numbered stalls are unticked in the review screen (never removed, never when fewer than 5 numbers were read). On that plan the 42 tables were all unticked. The review preview now shows the plan picture under the boxes, with each box's code.
- Several files in the folder were not exhibition plans (a church, an auditorium, offices), so their counts say nothing.
- Still missing: expected stall counts per plan for a real pass-rate, and real DXF/SVG/PDF plans.

## Real-plan check with hand counts, 2026-12-11

Stalls were counted by hand on 10 of the plan images (stored locally in `plans/expected.csv`, not committed). `npm run eval:floorplans:ocr` now reports, per plan and in total, how many stalls the review screen would leave ticked against that count. Error total (sum of the absolute differences over the counted stalls): **14% at the start of this round, 9% after it** (63 to about 42 of 455).

What changed the number, in order of effect:

- **Reading the number only:** the reader keeps the largest line in a box (not "6 m2" under the number), ignores outline pieces, tries lettering turned either way, and enlarges small crops bicubically. Codes read on the estiv plan went from 19 to 34 (31 real stalls; a few reads are noise); on the small exhibition_floor_plan from 6 to 12 (13 real).
- **Numbers printed beside empty boxes** are read from a strip next to the box (architectural-style plans): 40 to 50 of 51 on the plan that had ten narrow stalls with numbers outside.
- **Narrow stalls** were being dropped as "letter counters"; a small region whose short side is a stall's width is now kept.
- **Not-a-stall boxes** are unticked once numbers dominate: boxes holding a word (Catering), boxes filled with, or outlined in, a colour no numbered stall has, and (with 15+ numbered) boxes outside a 3x size band.

Tried and dropped: a digits-only second read for small numbers (no plan improved), a 3x size band from 10 numbered stalls, and trusting outline colour on a 40% majority (each fixed one plan and broke another).

Still open on these plans: colour-coded plans where few numbers are readable (expo19: 24 ticked of 38 real, because stall sizes and colours vary and only 13 numbers were read), small boxes such as doors and windows that look like narrow stalls (images (1): 21 ticked of 16), and pictures under about 1000px, which now show a warning in the dialog.

## PDF plans are read from their drawing, 2026-12-11

Most plans exported from CAD or design tools keep their stalls as vector paths inside the PDF. The import now reads page 1's drawing instructions (pdf.js operator list): rectangles and closed straight-line paths that are stroked or filled become shapes, loose lines are assembled into boxes, and the printed text becomes the stall codes. PDFs have no layers, so shapes are grouped by their fill or outline colour (stalls are usually coloured alike). A page with fewer than three stall-sized shapes in its drawing (a scan, a placed picture) falls back to detecting stalls in the rendered page as before. Measured on four generated PDFs (stroked rectangles with text, filled paths under a transform, loose lines, coloured blocks beside curved tables): all exact. No real organizer PDFs were available to test.

## Where things stand, end of 2026-12-11

Measured on 14 hand-counted plan images (stalls the review screen would leave ticked, against the count made by hand): total error **5%** (about 32 of 649 stalls), from 14% at the start of the day. Best cases are exact; the worst remaining is the ICC plan (about 12 too many: demo areas and building details the size of stalls).

Built since the sections above, all merged with CI green:

- Detector: smaller colour-block stalls (5 px), small blocks must be squarish and not near-white, letter holes are not stalls (checked by the thickness of the ink around them), narrow stalls kept, doors and windows unticked on plans of one stall size, small stalls that touch kept.
- Number reader: largest line only, turned lettering, bicubic enlargement, numbers beside empty boxes, lone letters dropped, words and unlike fill or outline colours unticked.
- DXF: blocks inside blocks (four levels, composed transforms), SOLID and 3DFACE stalls, ATTRIB block attributes as stall numbers, real stall sizes from $INSUNITS.
- SVG: `<use>`/`<symbol>` booths, real stall sizes from a physical width and viewBox.
- PDF: vector reading with text as codes, number reading from the picture when the drawing has no text, page choice, limits (1,000,000 instructions, 20 s).
- Review screen: click a box to tick, tick/untick all, hover highlight, prefix and first number for unnumbered stalls, size warning for small pictures, imported/pasted/generated stalls selected afterwards.

Tried and dropped (each fixed one plan and broke another, so they are not worth repeating without new data): a digits-only second read, blurring before colour grouping, a looser colour match, splitting touching stalls along faint lines or by their numbers (the rows are broken into fragments by JPEG noise before any splitting could happen), tighter size bands that depend on how many numbers were read.

Still open, and what it needs:

- Touching same-colour stalls on JPEG plans (images-jfif style): needs a step that rebuilds fragments into whole strips; one plan shows it, so no regression net yet.
- Real organizer DXF, SVG and PDF files: everything vector-side was tested on generated files only.
- More hand counts: the 14 plans are what every tuning decision was judged on; more would show overfitting.
- Placing an import clear of existing stalls (shrink into the free area) is a product decision.


## Undo after creating stalls, 2026-12-11

The message after an import (also after Generate stalls and paste) has an Undo button for 15 seconds. It calls `POST .../floor-plan-layouts/:id/undo-draw-stalls` with the plan version the creation produced and the ids of the stalls it created. The server removes them all or none: the plan must still be a draft at exactly that version (so anything done to the plan since, even a nudge, makes Undo refuse and the message says to remove the stalls from the stall list instead), every stall must be on this plan, and none may be reserved, sold, assigned to an exhibitor, booked or on a published plan (the same rules as deleting a stall one by one). One version bump and one audit entry (`floor_plan.stalls_undone`). Tests: five server tests, two browser tests (undo removes them; undo refused after the plan changed).

## Reading runs by itself, 2026-12-26

Reading the numbers is what unticks tables, rooms and legend boxes, so it now starts as soon as a picture is imported, and Create waits until it ends or is cancelled. That exposed a hang that was already there: `canvas.toBlob` sometimes never calls back when used for hundreds of crops (3 of about 380 calls lost in each stuck run), and one lost call left the reading waiting forever. Crops now go to the reader as BMP bytes without a canvas, and a single read may take at most 20 seconds.
