# Floor plan import: accuracy measurement

Runs the Import dialog's own readers and detector over a folder of real organizer plans and reports how many stalls were found against how many you expected. It decides whether OCR, a trained detector (for example Detectron2) or vision-AI is worth building; see `docs/product/FP-EXTRACTION_ROADMAP_STATUS.md`.

## Use

1. Put plan files in `tools/floorplan-eval/plans/` (ignored by git: these are customer files, never commit them). Supported: `.svg`, `.dxf`, `.png`, `.jpg`.
   - **PDFs:** page 1's drawing instructions are read the way the app reads them (exact stalls and text labels). A scanned PDF or one with a picture placed on the page has no drawing and is reported as such: the app detects stalls in the rendered page for those, so export page 1 as a PNG about 2400px wide and measure that.
2. Add `tools/floorplan-eval/plans/expected.csv` with the stall count you expect for each file (count them by eye on the plan):

   ```csv
   file,stalls
   hall-a.dxf,142
   expo-2026.png,88
   ```

   Files without a row are still run and show only what was detected.
3. Run `npm run eval:floorplans`.
4. Read the table printed in the terminal, or `plans/report.md` and `plans/report.json`.

Options (environment variables): `FLOORPLAN_DIR` plans folder, `TOLERANCE` allowed error as a fraction (default `0.1`, minimum 1 stall), `REPORT_DIR` where the report is written.

## Reading the report

| Column | Meaning |
|---|---|
| Within tolerance | Files where the detected count is close enough to the expected count. The headline number per file type. |
| If best layer chosen | Same, if the organizer had picked the right layer in the dialog. A big gap to the column before means the default layer guess is the problem, not detection. |
| Median error | Typical miss as a share of the expected count. |
| Recall / Precision | Of the stalls expected, how many were reached; of the stalls found, how many were wanted. Counts only. |
| Labelled | Vector files: share of detected stalls that got a code from the file's own text. Low means organizers will mostly type or auto-number codes. |
| Result | `missed` (too few found) or `too many` (hall outline, zones or decoration counted as stalls). |

## What it does not measure

- **Position and shape.** It compares counts, so a plan with the right count but wrong shapes still scores `ok`. Spot-check a few plans in the real dialog too.
- **OCR of printed numbers.** Image stall numbers are read in the browser by the app; this tool does not run that step.
- **PDF rendering.** Scanned PDFs are not rendered here; see above.

## How to decide from the numbers

- SVG/DXF within tolerance on most plans: the parsers are good enough; fix the failing files' edge cases.
- Images within tolerance on most plans: keep the classical detector.
- Images mostly `missed` on scanned, shaded or photographed plans: that is the case for a trained model. Collect corrected imports as labelled data, train offline, run the model in the browser (ONNX).

## Stall-number reader (OCR)

`npm run eval:floorplans:ocr` runs the app's own detector and number reader (Tesseract, in Node here, in the browser in the app) over every PNG/JPG in the plans folder. It writes `plans/ocr-report.md` and, for each plan, `plans/overlays/<name>.png`: the plan with every detected box drawn green (number read), red (lettering that could not be read) or grey (empty). Judge by eye; set `ONLY=<part of a file name>` to run one plan. It takes a few seconds per plan.

What the numbers mean: "Read" is how many stalls got a code, "Unreadable" had lettering but no usable read, "Blank" had nothing in them. A red box is not always a stall: the detector also boxes furniture, rooms and legend items on busy plans, which is why unreadable counts are high there.

If `plans/expected.csv` lists a plan, the OCR report also shows how many stalls the review screen would leave ticked (found minus unticked) against your count, per plan and as one total ("off by N stalls across M counted"). Use that total to check that a change to the detector, reader or filters helps overall: 14% on the first ten hand-counted plans.
