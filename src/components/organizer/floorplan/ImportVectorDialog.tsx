import { useEffect, useMemo, useRef, useState } from "react";
import { FileUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { DrawnStallInput } from "@/hooks/organizer/useFloorPlanLayout";
import { IMPORT_ACCEPT, parseVectorFile } from "./vectorImport/parseFile";
import { assignLabels, buildCandidates, cornersOf, overlappingBoxes, fitToCanvas, fitToFrame, sizeLabels, sizeLabelsFromScale, parseStallSize, planScaleFromImport, summarizeLayers, typicalSideMetres } from "./vectorImport/candidates";
import { assignCodes, codeIssues, type CodeIssue } from "./vectorImport/codes";
import { boundsOf, fitIntoFreeSpace, placeBox } from "./vectorImport/freeSpace";
import { VectorImportError, type Entity, type ParsedVector, type ShapeEntity, type TextEntity } from "./vectorImport/types";
import { OCR_LAYER } from "./vectorImport/ocr/readStallLabels";
import { OcrPanel } from "./OcrPanel";
import { visualBounds, type Obstacle } from "./floorPlanGeometry";
import { unlikeNumberedStalls } from "./vectorImport/lookalike";
import { stallsToCheck, summarizeReview } from "./importReview";

// Match the server's limits on one draw-stalls request.
const MAX_IMPORT = 1000;
const MAX_PRICE = 100000000;
// A stable empty list, so omitting a prop does not change identity on every render.
const NO_OBSTACLES: Obstacle[] = [];

const ISSUE_TEXT: Record<CodeIssue, string> = {
  empty: "Needs a code",
  "too-long": "Code too long",
  duplicate: "Used twice in this file",
  exists: "Already used in this exhibition",
};

type StallType = DrawnStallInput["stallType"];

export interface ImportOptions {
  /** The plan picture, when the organizer also wants it as the plan background. */
  background?: File;
  /** Metres per canvas unit, when the file states its units and the plan has no scale yet. */
  scaleMetresPerUnit?: number;
}

interface ImportVectorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  existingCodes: string[];
  /** Stalls already on the plan (canvas units), shown faintly on the preview so an overlap can be seen. */
  existingBoxes?: Obstacle[];
  /** Aisles, stages, labels and other plan elements (canvas units); they count as taken like the stalls do. */
  elementBoxes?: Obstacle[];
  canvasWidth: number;
  canvasHeight: number;
  pending: boolean;
  /** Offer to use the plan picture as the plan background too. Omitted when the user cannot upload one. */
  canSetBackground?: boolean;
  /** The plan already has a background, which using the picture would replace. */
  hasBackground?: boolean;
  /** The plan has no scale yet, so one stated by the file may be saved. */
  needsScale?: boolean;
  onSubmit: (stalls: DrawnStallInput[], options: ImportOptions) => void;
}

/** Plan pictures smaller than this (long side, in pixels) usually have lettering too small to read. */
const SMALL_IMAGE_SIDE = 1000;
/** A PDF whose text gave codes to at least this share of the chosen stalls needs no number reading. */
const PDF_LABELLED_ENOUGH = 0.5;
/** The server takes background pictures up to this size. */
const MAX_BACKGROUND_BYTES = 5 * 1024 * 1024;

export function ImportVectorDialog({ open, onOpenChange, existingCodes, existingBoxes = NO_OBSTACLES, elementBoxes = NO_OBSTACLES, canvasWidth, canvasHeight, pending, canSetBackground = false, hasBackground = false, needsScale = false, onSubmit }: ImportVectorDialogProps) {
  const [fileName, setFileName] = useState("");
  const [entities, setEntities] = useState<Entity[] | null>(null);
  const [parsedMeta, setParsedMeta] = useState<Pick<ParsedVector, "source" | "frame" | "imageFile">>({});
  const [skipped, setSkipped] = useState(0);
  // A PDF may have several pages (one per hall); the file is kept so another page can be read without choosing it again.
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfPage, setPdfPage] = useState(1);
  const [pdfPages, setPdfPages] = useState(1);
  const [error, setError] = useState("");
  const [parsing, setParsing] = useState(false);
  // Each file choice gets a number; a slow earlier file must not overwrite a later one.
  const requestId = useRef(0);
  const [layers, setLayers] = useState<string[]>([]);
  const [codeEdits, setCodeEdits] = useState<Record<string, string>>({});
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  // Shapes unticked because they are far from the size of the stalls whose numbers were read.
  const [autoUnticked, setAutoUnticked] = useState<Set<string>>(new Set());
  const [stallType, setStallType] = useState<StallType>("standard");
  // Either the shorter side of a typical stall ("3") or one label for every stall ("3x3 m").
  const [size, setSize] = useState("");
  // The size filled in from the file's own drawing units (shown so the organizer knows where it came from), or "" when typed.
  const [sizeFromFile, setSizeFromFile] = useState("");
  const [unitScale, setUnitScale] = useState<number | undefined>(undefined);
  const [price, setPrice] = useState("");
  // How stalls without a number from the file are named: prefix and first number, counting in reading order.
  const [codePrefix, setCodePrefix] = useState("S-");
  const [codeStart, setCodeStart] = useState("1");
  // The stall the pointer or keyboard is on, highlighted both in the list and on the preview.
  const [hovered, setHovered] = useState<string | null>(null);
  // Shrink the import into the largest free area instead of spreading it over stalls already on the plan.
  const [fitFree, setFitFree] = useState(false);
  // Show only the stalls that deserve a second look (a problem, or a name the plan did not give), or only those with a
  // problem. The list is fixed when the filter is chosen, so a stall does not vanish while its code is being typed.
  const [filter, setFilter] = useState<{ kind: "check" | "fix"; ids: Set<string> } | null>(null);
  // While numbers are being read, boxes that are not stalls are still ticked, so nothing may be created yet.
  const [readingNumbers, setReadingNumbers] = useState(false);
  const [useAsBackground, setUseAsBackground] = useState(false);

  const allCandidates = useMemo(() => (entities ? buildCandidates(entities) : []), [entities]);
  const layerSummary = useMemo(() => summarizeLayers(allCandidates), [allCandidates]);
  const candidates = useMemo(() => allCandidates.filter((c) => layers.includes(c.layer)), [allCandidates, layers]);
  const fitted = useMemo(
    () =>
      parsedMeta.frame
        ? fitToFrame(candidates, parsedMeta.frame.width, parsedMeta.frame.height, canvasWidth, canvasHeight)
        : fitToCanvas(candidates, canvasWidth, canvasHeight),
    [candidates, parsedMeta.frame, canvasWidth, canvasHeight]
  );
  const generated = useMemo(
    () => (entities ? assignCodes(candidates, assignLabels(candidates, entities), existingCodes, codePrefix.trim().slice(0, 20), Number(codeStart)) : new Map<string, string>()),
    [candidates, entities, existingCodes, codePrefix, codeStart]
  );

  // Per-stall sizes from the organizer's one real-world measurement, unless they typed one label for every stall.
  // A size taken from the file's own units is exact for every stall, whichever layers are chosen; a typed one is scaled from the median.
  const typedSize = useMemo(() => parseStallSize(size), [size]);
  const sizeIsFromFile = sizeFromFile !== "" && size === sizeFromFile;
  const sizes = useMemo(
    () => (unitScale && sizeIsFromFile ? sizeLabelsFromScale(candidates, unitScale) : typedSize?.kind === "side" ? sizeLabels(candidates, typedSize.metres) : new Map<string, string>()),
    [candidates, typedSize, sizeIsFromFile, unitScale]
  );

  // The plan picture itself, so each box can be checked against what it sits on.
  const [previewUrl, setPreviewUrl] = useState("");
  useEffect(() => {
    if (!parsedMeta.imageFile) {
      setPreviewUrl("");
      return;
    }
    const url = URL.createObjectURL(parsedMeta.imageFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [parsedMeta.imageFile]);

  // Everything already on the plan, rotated things at the area they really cover.
  const taken = useMemo(() => [...existingBoxes, ...elementBoxes].map(visualBounds), [existingBoxes, elementBoxes]);
  // Where the whole group would fit among what is already on the plan (null: it is empty, or no area is big enough).
  const groupBounds = useMemo(() => boundsOf(fitted.stalls), [fitted.stalls]);
  const freePlacement = useMemo(
    () => (groupBounds && taken.length > 0 ? fitIntoFreeSpace(canvasWidth, canvasHeight, taken, groupBounds) : null),
    [groupBounds, taken, canvasWidth, canvasHeight]
  );
  const placement = fitFree ? freePlacement : null;
  const placedStalls = useMemo(() => (placement ? fitted.stalls.map((s) => placeBox(s, placement)) : fitted.stalls), [fitted.stalls, placement]);
  // Stalls already on the plan may be drawn at another scale, so the file only speaks for a plan without any.
  const planScale = needsScale && sizeIsFromFile && existingBoxes.length === 0 ? planScaleFromImport(unitScale, fitted.scale * (placement?.scale ?? 1)) : undefined;
  // The background always fills the canvas, so it only lines up with stalls that were not shrunk into the free area.
  const picture = canSetBackground ? parsedMeta.imageFile : undefined;
  const backgroundBlock = !picture
    ? null
    : picture.size > MAX_BACKGROUND_BYTES
      ? "This picture is over 5 MB, too large for a background."
      : placement
        ? "Not possible while the stalls are fitted into free space: they would not line up with the picture."
        : null;
  const rows = useMemo(
    () => placedStalls.map((s) => ({ ...s, code: codeEdits[s.id] ?? generated.get(s.id) ?? "", include: !excluded.has(s.id) })),
    [placedStalls, generated, codeEdits, excluded]
  );
  const included = rows.filter((r) => r.include);
  const overlapping = useMemo(() => overlappingBoxes(rows.filter((r) => r.include), taken), [rows, taken]);
  const issues = useMemo(() => codeIssues(included.map((r) => ({ id: r.id, code: r.code })), existingCodes), [included, existingCodes]);
  const inexact = candidates.filter((c) => !c.exact).length;
  const priceValue = price.trim() === "" ? NaN : Number(price);

  const problem = !entities
    ? null
    : included.length === 0
      ? "Select at least one stall to import."
      : included.length > MAX_IMPORT
        ? `Import at most ${MAX_IMPORT} stalls at a time. Untick some or choose fewer layers.`
        : issues.size > 0
          ? `Fix ${issues.size} stall ${issues.size === 1 ? "code" : "codes"} marked in red.`
          : !Number.isFinite(priceValue) || priceValue < 0
            ? "Enter a price (0 or more) for the imported stalls."
            : priceValue > MAX_PRICE
              ? `The price can be at most ${MAX_PRICE.toLocaleString("en-IN")}.`
              : null;

  // Numbers read from the picture replace any earlier read; typed edits are kept (they are keyed by stall).
  function applyOcrLabels(labels: TextEntity[], notStalls: TextEntity[] = []) {
    setEntities((current) => (current ? [...current.filter((e) => !(e.kind === "text" && e.layer === OCR_LAYER)), ...labels] : current));
    // Chairs, tables, rooms and legend icons are boxes too. Once numbers are read, untick the unnumbered boxes that are
    // far from the size of the numbered stalls; an earlier automatic unticking is replaced, the organizer's own choices stay.
    const codes = assignLabels(allCandidates, labels);
    const flagged = unlikeNumberedStalls(allCandidates, new Set(codes.keys()), new Set(assignLabels(allCandidates, notStalls).keys()), codes);
    setExcluded((current) => {
      const next = new Set(current);
      autoUnticked.forEach((id) => next.delete(id));
      flagged.forEach((id) => next.add(id));
      return next;
    });
    setAutoUnticked(flagged);
    setFilter(null);
  }
  // Share of the chosen stalls that got their code from text in the PDF (not from reading the picture); when most did not, the numbers can be read from the picture.
  const labelledShare = useMemo(() => (entities && candidates.length > 0 ? assignLabels(candidates, entities.filter((e) => e.layer !== OCR_LAYER)).size / candidates.length : 1), [candidates, entities]);
  const pdfStallShapes = useMemo<ShapeEntity[]>(() => candidates.map((c) => ({ kind: "shape", points: cornersOf(c), layer: c.layer })), [candidates]);
  function setIncluded(id: string, include: boolean) {
    setExcluded((current) => {
      const next = new Set(current);
      if (include) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  // Stalls whose code came from the file (or was read from the picture), as opposed to an automatic S-001.
  const labelled = useMemo(() => (entities ? new Set(assignLabels(candidates, entities).keys()) : new Set<string>()), [candidates, entities]);
  const review = useMemo(
    () => summarizeReview(rows.map((r) => ({ id: r.id, include: r.include, labelled: labelled.has(r.id) || r.id in codeEdits, hasIssue: issues.has(r.id) }))),
    [rows, labelled, codeEdits, issues]
  );
  const toCheck = useMemo(
    () => stallsToCheck(rows.map((r) => ({ id: r.id, include: r.include, labelled: labelled.has(r.id) || r.id in codeEdits, hasIssue: issues.has(r.id) }))),
    [rows, labelled, codeEdits, issues]
  );
  const shownRows = filter ? rows.filter((r) => filter.ids.has(r.id)) : rows;
  const detectedShapes = useMemo(() => (entities ?? []).filter((e): e is ShapeEntity => e.kind === "shape"), [entities]);

  function reset() {
    setFileName("");
    setEntities(null);
    setParsedMeta({});
    setSkipped(0);
    setError("");
    setLayers([]);
    setCodeEdits({});
    setExcluded(new Set());
    setAutoUnticked(new Set());
    // A size filled in from the previous file says nothing about the next one; a typed one is kept, like the price.
    if (sizeIsFromFile) setSize("");
    setSizeFromFile("");
    setUnitScale(undefined);
    setHovered(null);
    setFitFree(false);
    setFilter(null);
    setUseAsBackground(false);
  }

  async function handleFile(file: File, page = 1) {
    const id = ++requestId.current;
    const hasTypedSize = size.trim() !== "" && !sizeIsFromFile;
    reset();
    setFileName(file.name);
    setParsing(true);
    // Choosing a different file starts again at page 1; choosing another page of the same file keeps it.
    if (file !== pdfFile) {
      setPdfFile(null);
      setPdfPages(1);
    }
    setPdfPage(page);
    try {
      const parsed = await parseVectorFile(file, page);
      if (id === requestId.current && parsed.pageCount !== undefined) {
        setPdfFile(file);
        setPdfPages(parsed.pageCount);
      }
      const found = summarizeLayers(buildCandidates(parsed.entities));
      if (id !== requestId.current) return;
      if (found.length === 0) {
        const none = new VectorImportError(
          parsed.pageCount && parsed.pageCount > 1
            ? `No stall-sized shapes were found on page ${page}. Choose another page.`
            : "No stall-sized shapes were found in this file. Check that stalls are drawn as rectangles or closed shapes."
        );
        none.pageCount = parsed.pageCount;
        throw none;
      }
      setEntities(parsed.entities);
      setParsedMeta({ source: parsed.source, frame: parsed.frame, imageFile: parsed.imageFile });
      setSkipped(parsed.skipped);
      setLayers([found[0].layer]);
      // A file that states its units gives real stall sizes without asking, unless the organizer typed one.
      const side = typicalSideMetres(buildCandidates(parsed.entities).filter((c) => c.layer === found[0].layer), parsed.metresPerUnit);
      if (side !== null && !hasTypedSize) {
        setSize(String(side));
        setSizeFromFile(String(side));
        setUnitScale(parsed.metresPerUnit);
      }
    } catch (err) {
      if (id !== requestId.current) return;
      if (err instanceof VectorImportError && err.pageCount !== undefined) {
        setPdfFile(file);
        setPdfPages(err.pageCount);
      }
      setError(err instanceof VectorImportError ? err.message : "This file could not be read.");
    } finally {
      if (id === requestId.current) setParsing(false);
    }
  }

  function toggleLayer(layer: string) {
    // Edits and unticked stalls are keyed by stall id, which does not change with the layer choice, so keep them.
    setFilter(null);
    setLayers((current) => (current.includes(layer) ? current.filter((l) => l !== layer) : [...current, layer]));
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (problem || pending || readingNumbers || !entities) return;
    onSubmit(
      included.map((r) => ({
        code: r.code.trim(),
        stallType,
        size: typedSize?.kind === "label" ? typedSize.label : sizes.get(r.id),
        price: priceValue,
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        rotation: r.rotation,
      })),
      { background: useAsBackground && picture && !backgroundBlock ? picture : undefined, scaleMetresPerUnit: planScale }
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] max-sm:max-h-[90dvh] overflow-y-auto">
        <form onSubmit={handleSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Import stalls from a plan file</DialogTitle>
            <DialogDescription>
              Choose an SVG, DXF, image or PDF of the plan. Stalls are detected, you review and fix them, and only then are they created on this draft. The file itself is
              not uploaded{canSetBackground ? ", unless you also use it as the background" : ""}.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1.5">
            <Label htmlFor="import-file">Plan file (SVG, DXF, PNG, JPG, WebP or PDF)</Label>
            <Input
              id="import-file"
              type="file"
              accept={IMPORT_ACCEPT}
              disabled={pending || parsing}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFile(file);
                e.target.value = "";
              }}
            />
            {parsing && (
              <p className="text-xs text-muted-foreground" role="status">
                Reading {fileName}...
              </p>
            )}
            {fileName && !error && !parsing && entities && <p className="text-xs text-muted-foreground">{fileName}</p>}
            {pdfFile && pdfPages > 1 && (
              <div className="flex items-center gap-2 pt-1">
                <Label htmlFor="import-pdf-page" className="text-xs font-normal text-muted-foreground">
                  This PDF has {pdfPages} pages. Page to import
                </Label>
                <Select value={String(pdfPage)} onValueChange={(value) => void handleFile(pdfFile, Number(value))} disabled={pending || parsing}>
                  <SelectTrigger id="import-pdf-page" className="h-8 w-24">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Array.from({ length: Math.min(pdfPages, 50) }, (_, i) => (
                      <SelectItem key={i + 1} value={String(i + 1)}>
                        Page {i + 1}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          {error && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}

          {entities && (
            <>
              {/* One layer leaves nothing to choose (always the case for pictures). */}
              {layerSummary.length > 1 && (
                <div className="space-y-1.5">
                  <Label>Which layers hold the stalls?</Label>
                  <div className="flex flex-wrap gap-2">
                    {layerSummary.map((l) => (
                      <Button
                        key={l.layer}
                        type="button"
                        size="sm"
                        variant={layers.includes(l.layer) ? "secondary" : "outline"}
                        aria-pressed={layers.includes(l.layer)}
                        onClick={() => toggleLayer(l.layer)}
                      >
                        {l.layer} ({l.count})
                      </Button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="import-code-prefix">Name stalls without a number</Label>
                  <div className="flex gap-2">
                    <Input id="import-code-prefix" aria-label="Code prefix" value={codePrefix} maxLength={20} onChange={(e) => setCodePrefix(e.target.value)} className="w-24" placeholder="S-" />
                    <Input id="import-code-start" aria-label="First number" type="number" min={1} max={99999} value={codeStart} onChange={(e) => setCodeStart(e.target.value)} className="w-24" />
                  </div>
                  <p className="text-xs text-muted-foreground">A prefix and the first number, counting row by row, left to right.</p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="import-type">Type for all</Label>
                  <Select value={stallType} onValueChange={(v) => setStallType(v as StallType)}>
                    <SelectTrigger id="import-type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="premium">Premium</SelectItem>
                      <SelectItem value="standard">Standard</SelectItem>
                      <SelectItem value="basic">Basic</SelectItem>
                      <SelectItem value="corner">Corner</SelectItem>
                      <SelectItem value="island">Island</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="import-price">Price for all (₹)</Label>
                  <Input id="import-price" type="number" min={0} value={price} onChange={(e) => setPrice(e.target.value)} placeholder="e.g. 15000" />
                </div>
                <div className="space-y-1.5 sm:col-span-3">
                  <Label htmlFor="import-size">Stall size (optional)</Label>
                  <Input id="import-size" className="sm:max-w-40" value={size} maxLength={40} onChange={(e) => setSize(e.target.value)} placeholder="3 or 3x3 m" />
                  <p className="text-xs text-muted-foreground">
                    {typedSize?.kind === "label"
                      ? `Every stall is labelled "${typedSize.label}".`
                      : sizes.size > 0
                        ? `Each stall gets its own size from the drawing, for example ${Array.from(sizes.values())[0]}.`
                        : "Enter the shorter side of a typical stall in metres (3) to size every stall from the drawing, or one size for all of them (3x3 m)."}
                    {sizeIsFromFile && " This size comes from the units stated in the file; change it if the plan is not drawn to scale."}
                    {planScale !== undefined && " The plan's scale is set from them too."}
                  </p>
                </div>
              </div>

              {parsedMeta.source === "image" && parsedMeta.imageFile && (
                <OcrPanel key={fileName} imageFile={parsedMeta.imageFile} shapes={detectedShapes} disabled={pending} autoStart onBusyChange={setReadingNumbers} onLabels={applyOcrLabels} />
              )}
              {parsedMeta.source === "pdf" && parsedMeta.imageFile && candidates.length > 0 && labelledShare < PDF_LABELLED_ENOUGH && (
                // The drawing has no readable text for most stalls (numbers drawn as outlines): read them from the rendered page.
                <OcrPanel key={fileName} imageFile={parsedMeta.imageFile} shapes={pdfStallShapes} disabled={pending} onBusyChange={setReadingNumbers} onLabels={applyOcrLabels} />
              )}
              {autoUnticked.size > 0 && (
                <p className="text-xs text-muted-foreground" role="status">
                  {autoUnticked.size} shape{autoUnticked.size === 1 ? " was" : "s were"} unticked because {autoUnticked.size === 1 ? "it is" : "they are"} much bigger or smaller than the stalls
                  whose numbers were read, hold a word instead of a number, or are filled with a colour none of the numbered stalls has (tables, chairs, rooms, legend, catering). Tick any that are real stalls.
                </p>
              )}

              <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-2" role="status" aria-label="Review summary">
                <p className="text-sm font-medium">
                  {review.ready + review.autoNamed + review.problems} stalls will be created
                  {review.problems === 0 && review.autoNamed === 0 ? ". Everything looks ready." : "."}
                </p>
                <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                  <li className="text-muted-foreground">{review.ready} named from the plan</li>
                  {review.autoNamed > 0 && <li className="text-warning-ink">{review.autoNamed} named automatically: check the numbers</li>}
                  {review.problems > 0 && <li className="text-destructive">{review.problems} need fixing before you can create</li>}
                  {review.unticked > 0 && <li className="text-muted-foreground">{review.unticked} left out</li>}
                </ul>
                {(toCheck.size > 0 || filter) && (
                  <div className="flex flex-wrap gap-2">
                    {issues.size > 0 && filter?.kind !== "fix" && (
                      <Button type="button" variant="outline" size="sm" onClick={() => setFilter({ kind: "fix", ids: new Set(issues.keys()) })}>
                        Show the {issues.size} to fix
                      </Button>
                    )}
                    {toCheck.size > issues.size && filter?.kind !== "check" && (
                      <Button type="button" variant="outline" size="sm" onClick={() => setFilter({ kind: "check", ids: toCheck })}>
                        Show only the {toCheck.size} to check
                      </Button>
                    )}
                    {filter && (
                      <Button type="button" variant="outline" size="sm" onClick={() => setFilter(null)}>
                        Show all stalls
                      </Button>
                    )}
                  </div>
                )}
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Preview</Label>
                  <svg
                    viewBox={`0 0 ${canvasWidth} ${canvasHeight}`}
                    className="w-full rounded-lg border border-border bg-muted/30"
                    role="img"
                    aria-label={`Preview of ${included.length} stalls to import`}
                  >
                    {previewUrl && parsedMeta.frame && (() => {
                      const picture = {
                        x: (canvasWidth - parsedMeta.frame.width * fitted.scale) / 2,
                        y: (canvasHeight - parsedMeta.frame.height * fitted.scale) / 2,
                        width: parsedMeta.frame.width * fitted.scale,
                        height: parsedMeta.frame.height * fitted.scale,
                      };
                      const shown = placement ? placeBox(picture, placement) : picture;
                      return <image href={previewUrl} x={shown.x} y={shown.y} width={shown.width} height={shown.height} opacity={0.55} preserveAspectRatio="none" />;
                    })()}
                    {[...existingBoxes, ...elementBoxes].map((b, i) => (
                      <rect key={`existing-${i}`} transform={b.rotation ? `rotate(${b.rotation} ${b.x + b.width / 2} ${b.y + b.height / 2})` : undefined} x={b.x} y={b.y} width={b.width} height={b.height} className="fill-muted-foreground/10 stroke-muted-foreground/50" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" aria-hidden="true" />
                    ))}
                    {rows.map((r) => (
                      <rect
                        key={r.id}
                        x={r.x}
                        y={r.y}
                        width={r.width}
                        height={r.height}
                        transform={r.rotation ? `rotate(${r.rotation} ${r.x + r.width / 2} ${r.y + r.height / 2})` : undefined}
                        onClick={() => setIncluded(r.id, !r.include)}
                        onMouseEnter={() => setHovered(r.id)}
                        onMouseLeave={() => setHovered((current) => (current === r.id ? null : current))}
                        aria-hidden="true"
                        className={cn(
                          "stroke-1 cursor-pointer hover:stroke-2",
                          hovered === r.id && "stroke-[3]",
                          !r.include
                            ? "fill-transparent stroke-muted-foreground/40"
                            : issues.has(r.id)
                              ? "fill-destructive/30 stroke-destructive"
                              : filter?.kind === "check" && toCheck.has(r.id)
                                ? "fill-warning/30 stroke-warning"
                                : "fill-primary/20 stroke-primary"
                        )}
                        vectorEffect="non-scaling-stroke"
                      />
                    ))}
                    {previewUrl &&
                      rows
                        .filter((r) => r.include && r.code && Math.min(r.width, r.height) >= 12)
                        .map((r) => (
                          <text
                            key={r.id}
                            x={r.x + r.width / 2}
                            y={r.y + r.height / 2}
                            fontSize={Math.min(16, Math.max(6, Math.min(r.width, r.height) * 0.4))}
                            textAnchor="middle"
                            dominantBaseline="central"
                            className="fill-foreground font-medium pointer-events-none"
                            paintOrder="stroke"
                            stroke="hsl(var(--background))"
                            strokeWidth={2}
                          >
                            {r.code}
                          </text>
                        ))}
                  </svg>
                  <p className="text-xs text-muted-foreground">
                    {included.length} of {rows.length} stalls selected, scaled to fit this plan. Click a box to tick or untick it. Existing stalls on the plan may overlap them; drag to
                    adjust afterwards.
                  </p>
                  {placement && (
                    <p className="text-xs text-muted-foreground" role="status">
                      Fitted into the free area of the plan at {Math.round(placement.scale * 100)}% of the size the whole plan would give.{" "}
                      <button type="button" className="underline underline-offset-2" onClick={() => setFitFree(false)}>
                        Use the whole plan instead
                      </button>
                    </p>
                  )}
                  {!placement && overlapping.length > 0 && (
                    <p className="text-xs text-warning-ink" role="status">
                      {overlapping.length} of the selected stalls would sit on top of {elementBoxes.length > 0 ? "stalls, aisles or other items" : "stalls"} already on this plan (dashed grey on the preview).{" "}
                      {freePlacement ? (
                        <button type="button" className="underline underline-offset-2" onClick={() => setFitFree(true)}>
                          Fit into free space
                        </button>
                      ) : (
                        "There is no free area big enough to fit them in."
                      )}{" "}
                      <button type="button" className="underline underline-offset-2" onClick={() => setExcluded((current) => new Set([...current, ...overlapping.map((r) => r.id)]))}>
                        Leave out the {overlapping.length} that overlap
                      </button>{" "}
                      After creating them the new stalls are selected, so you can drag the whole group aside.
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label>Stalls</Label>
                    <div className="flex flex-wrap gap-1">
                      <Button type="button" variant="ghost" size="sm" className="h-9 px-3 text-xs sm:h-7 sm:px-2" onClick={() => {
                          setExcluded(new Set());
                          setAutoUnticked(new Set());
                        }}>
                        Tick all
                      </Button>
                      <Button type="button" variant="ghost" size="sm" className="h-9 px-3 text-xs sm:h-7 sm:px-2" onClick={() => setExcluded(new Set(rows.map((r) => r.id)))}>
                        Untick all
                      </Button>
                      {labelled.size > 0 && labelled.size < rows.length && (
                        <Button type="button" variant="ghost" size="sm" className="h-9 px-3 text-xs sm:h-7 sm:px-2" onClick={() => setExcluded(new Set(rows.filter((r) => !labelled.has(r.id)).map((r) => r.id)))}>
                          Untick those without a number
                        </Button>
                      )}
                    </div>
                  </div>
                  {/* "relative" keeps the tick boxes' hidden inputs inside this list; without it they stretch the whole dialog. */}
                  <div className="relative sm:max-h-72 sm:overflow-y-auto rounded-lg border border-border divide-y divide-border">
                    {filter && shownRows.length === 0 && <p className="p-3 text-xs text-muted-foreground">Nothing left to check.</p>}
                    {shownRows.map((r) => {
                      const issue = r.include ? issues.get(r.id) : undefined;
                      return (
                        <div
                          key={r.id}
                          className={cn("flex items-center gap-2 p-2", hovered === r.id && "bg-muted")}
                          onMouseEnter={() => setHovered(r.id)}
                          onMouseLeave={() => setHovered((current) => (current === r.id ? null : current))}
                          onFocus={() => setHovered(r.id)}
                          onBlur={() => setHovered((current) => (current === r.id ? null : current))}
                        >
                          <Checkbox
                            checked={r.include}
                            aria-label={`Import stall ${r.code || "without a code"}`}
                            onCheckedChange={(checked) =>
                              setExcluded((current) => {
                                const next = new Set(current);
                                if (checked) next.delete(r.id);
                                else next.add(r.id);
                                return next;
                              })
                            }
                          />
                          <Input
                            value={r.code}
                            maxLength={80}
                            aria-label="Stall code"
                            aria-invalid={!!issue}
                            className={cn("h-8 flex-1", issue && "border-destructive")}
                            onChange={(e) => setCodeEdits((current) => ({ ...current, [r.id]: e.target.value }))}
                          />
                          {issue && <span className="text-xs text-destructive w-36 shrink-0">{ISSUE_TEXT[issue]}</span>}
                          {!issue && !r.include && autoUnticked.has(r.id) && <span className="text-xs text-muted-foreground w-36 shrink-0">Unlike the numbered stalls</span>}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {picture && (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="import-background"
                      aria-label="Also use this picture as the plan background"
                      checked={useAsBackground && !backgroundBlock}
                      disabled={pending || !!backgroundBlock}
                      onCheckedChange={(checked) => setUseAsBackground(checked === true)}
                    />
                    <Label htmlFor="import-background" className="text-sm font-normal">
                      Also use this picture as the plan background
                    </Label>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {backgroundBlock ??
                      `The picture is uploaded and shown behind the stalls, also to visitors once you publish.${hasBackground ? " It replaces the current background." : ""}`}
                  </p>
                </div>
              )}
              {parsedMeta.source === "image" && parsedMeta.frame && Math.max(parsedMeta.frame.width, parsedMeta.frame.height) < SMALL_IMAGE_SIDE && (
                <p className="text-xs text-warning-ink" role="status">
                  This picture is small ({Math.round(parsedMeta.frame.width)} x {Math.round(parsedMeta.frame.height)} px), so printed numbers may be too tiny to read and some stalls may be
                  missed. A larger export of the plan (at least {SMALL_IMAGE_SIDE} px on the long side) reads better.
                </p>
              )}
              {parsedMeta.source === "pdf" && (
                <p className="text-xs text-muted-foreground">
                  Stalls were read from the PDF's own drawing, so their positions and sizes are exact, and the text printed next to them is used for their codes. {layerSummary.length > 1 &&
                    " PDFs have no layers, so the groups above are the fill and outline colours used in the drawing: choose the colour your stalls share."}
                </p>
              )}
              {parsedMeta.source === "image" && (
                <p className="text-xs text-muted-foreground">
                  Stalls were detected from the picture, so check each one. Those whose number could not be read are numbered automatically.
                  They are placed where they sit in the image, so they line up when the same image is the plan background.
                </p>
              )}
              {(inexact > 0 || skipped > 0) && (
                <p className="text-xs text-muted-foreground">
                  {inexact > 0 && `${inexact} shape${inexact === 1 ? " is" : "s are"} not clean rectangles, so their bounding box is used. `}
                  {skipped > 0 && `${skipped} element${skipped === 1 ? " was" : "s were"} skipped (circles, arcs, open or curved shapes, lines that do not close into a box, images, blocks nested more than four levels).`}
                </p>
              )}
              {readingNumbers && (
                <p className="text-xs text-muted-foreground" role="status">
                  You can create the stalls once their numbers are read, or cancel the reading.
                </p>
              )}
              {problem && (
                <p className="text-sm text-destructive" role="alert">
                  {problem}
                </p>
              )}
            </>
          )}

          {/* On a phone the Create button stays on screen while the long form scrolls; it sits over the sheet's own bottom padding. */}
          <DialogFooter className="max-sm:sticky max-sm:bottom-[calc(-1*max(1.5rem,env(safe-area-inset-bottom)))] max-sm:z-10 max-sm:-mx-6 max-sm:flex-row max-sm:gap-2 max-sm:border-t max-sm:border-border max-sm:bg-background max-sm:px-6 max-sm:pt-3 max-sm:pb-[max(1.5rem,env(safe-area-inset-bottom))]">
            <Button type="button" variant="outline" className="max-sm:flex-1" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" className="max-sm:flex-[2]" disabled={!entities || !!problem || pending || readingNumbers}>
              <FileUp className="w-4 h-4 mr-1" />
              {pending ? "Creating..." : `Create ${included.length || ""} stalls`.replace("  ", " ")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
