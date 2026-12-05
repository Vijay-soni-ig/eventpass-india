# Floor plan, advanced features: status

Last updated 2026-12-05. Follows `FP-EXTRACTION_ROADMAP_STATUS.md` (importing plans) and `../INTERACTIVE_FLOOR_PLAN_V1.md` (the base editor, publish and booking flow). Everything below is presentation or inventory control on top of the existing rule that **a stall is a real `Stall` row and double-booking protection stays in the backend and database**.

## What was added

| Area | What it does | Where |
|---|---|---|
| **Background management** | Replace or remove the venue image; opacity, dark/light (brightness) and fit (fit / fill / stretch); view-only hide while editing. Settings are saved per plan and carried through clone, publish, the public map and the exhibitor picker. The image is its own layer, so fading it never fades the stalls. | `BackgroundPanel`, `FloorPlanBackground`, `floor_plans.background*` columns |
| **Exhibitor stall map** | The exhibitor **Stalls** tab opens on a map. Approved exhibitors reserve from it and continue into booking; everyone else can browse with their own stalls outlined and a note saying why they cannot reserve. | `ParticipationStallMap`, `stallMapAccess.ts` |
| **OCR of stall numbers** | Opt-in step on image/PDF imports. Tesseract (WebAssembly) runs in the browser on each detected stall, with straightening, polarity handling, retries at other text heights, and repair of look-alike characters to the plan's numbering style. Also stops letter counters being detected as stalls. | `vectorImport/ocr/`, `OcrPanel` |
| **Map search, filters, compare, minimap** | Find a stall by code (Enter opens it and centres the map), max-price and size filters, compare up to 3 stalls, minimap when zoomed. Colour by status, price, **type** or **zone**. | `FloorPlanViewControls`, `StallCompare`, `floorPlanView.ts` |
| **Zones and bulk edit** | Optional zone label per stall (coloured on the map, listed with price spans). Select stalls (one exhibition at a time): set price, change price by %, set type, zone, size. **Bulk delete** only removes never-booked, unassigned stalls that are not on a published plan; the rest are kept and listed. | `BulkStallActions`, `PATCH /exhibitions/:id/stalls/bulk`, `POST .../bulk-delete` |
| **Real plan scale** | Calibrate a plan from the hall width, one stall's width, or a direct value. Stalls show real size and area (editor, public map, exhibitor picker, compare). **Apply scale** prices stalls per sq m (rounded) and/or writes size labels, skipping booked stalls. Carried through clone and publish. The snap grid becomes whole metres. | `ScalePanel`, `planScale.ts`, `POST .../apply-scale` |
| **Editor polish** | Smart guides while dragging, metre snap grid, copy/paste stalls (creates new stalls, works across halls), keyboard shortcut help (`?`). | `FloorPlanEditor`, `stallClipboard.ts`, `ShortcutsDialog` |
| **Holds** | Keep a free stall for one approved exhibitor, optionally until a date (max 120 days). Everyone else, and the public, sees it as reserved; the holder sees it as theirs; reserving clears the hold. Held stalls are excluded from public availability counts. | `stallHolds.ts`, `PUT/DELETE .../stalls/:id/hold` |
| **Waitlist** | An approved exhibitor can queue (max 5) for a stall someone else has reserved or held. When it frees up, the first in line is offered it as a 24 h hold with an in-app/email notification; a lapsed offer passes to the next. | `stallWaitlist.ts`, `/exhibitor/participations/:id/waitlist` |
| **Live map and printing** | Organizer **Live** tab: totals and revenue, colour by status or by recent bookings (heat), who has each stall, latest activity, refresh every 15 s. **Print map** / **Print with exhibitors** open a standalone A3 page (SVG plan, legend, stall list; all text escaped) for signage and exhibitor kits. | `LiveStallMap`, `printFloorPlan.ts`, `GET /exhibitions/:id/live-stalls` |
| **Visitor directory** | Public exhibitor directory searches by company on the server and links each exhibitor to their stall on the map; the map names who is in a sold stall. Only confirmed exhibitors are named, by public company name. | `ExhibitorDirectory`, `GET /public/exhibitions/:id/exhibitors?q=` |

## Decisions worth remembering

- **A hold is not a stall status.** The stall stays `available`; an active hold only changes who may reserve it and how it is shown. This kept every existing booking, payment and expiry path unchanged.
- **The waitlist has no timer.** Offers are made by a sweep that runs wherever stall availability is already read (and after a decline), so no release path needed to know about it. The cost: an offer appears the next time someone views that exhibition's stalls, not at the instant a stall frees up. If that proves too slow, run `processStallWaitlist` from the notification worker on an interval.
- **Bulk and scale operations reuse the single-stall rules per stall** and re-check inside each write, so a booking that lands mid-request is never overwritten. Skipped stalls are reported, not silently ignored.
- **All parsing and OCR run in the browser.** The plan image is never uploaded for import.
- **OCR assets are lazy and excluded from the initial-load JS budget** (they live in `dist/assets/ocr/`). CSP needs `'wasm-unsafe-eval'` in `script-src`, nothing broader.

## Not done, and why

| Item | Why | What unblocks it |
|---|---|---|
| **Vision-AI assist for plans** | Sends the organizer's plan to an external model: needs a provider and cost decision, an API key and a privacy position. | Product decision plus real sample plans. |
| **Accuracy of OCR and detection on real organizer plans** | Verified on synthetic plans and clean line art only (47/48 numbers right in the browser check). Stylised fonts, tiny numbers, vertical text and low-resolution scans are untested. | 10-20 real plans with the expected stall count. |
| **Timer-driven waitlist offers** | See decisions above. | Run the sweep from the worker if needed. |
| ~~Payment for homepage banner spots~~ | Built: five priced positions, all-India or one city, pay after approval, auto-refund before the start. See the homepage banner section of the A1 inventory. | GST on banner fees is not added (same as plan purchases); needs a finance decision. |
