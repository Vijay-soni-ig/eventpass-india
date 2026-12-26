import { useEffect, useMemo, useRef, useState } from "react";
import { FileUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { DrawnStallInput, StallPlacement } from "@/hooks/organizer/useFloorPlanLayout";
import { IMPORT_ACCEPT, parseVectorFile } from "./vectorImport/parseFile";
import { assignLabels, buildCandidates, cornersOf, overlappingBoxes, fitToCanvas, fitToFrame, sizeLabels, sizeLabelsFromScale, parseStallSize, planScaleFromImport, summarizeLayers, typicalSideMetres } from "./vectorImport/candidates";
import { assignCodes, codeIssues, readingOrder, type CodeIssue } from "./vectorImport/codes";
import { boundsOf, fitIntoFreeSpace, placeBox } from "./vectorImport/freeSpace";
import { VectorImportError, type Entity, type ParsedVector, type ShapeEntity, type TextEntity } from "./vectorImport/types";
import { OCR_LAYER } from "./vectorImport/ocr/readStallLabels";
import { ImportPreview, type PreviewBox } from "./ImportPreview";
import { ImportGroupBar } from "./ImportGroupBar";
import type { OwnValues } from "./importGroup";
import { OcrPanel } from "./OcrPanel";
import { visualBounds, type Obstacle } from "./floorPlanGeometry";
import { unlikeNumberedStalls } from "./vectorImport/lookalike";
import { stallsToCheck, summarizeReview } from "./importReview";
import { actionFor, countActions, importButtonLabel, importSummary, indexByCode, type ExistingStall } from "./importMatch";
import { compareStallCodes } from "@/lib/stallCodes";

// Match the server's limits on one draw-stalls request.
const MAX_IMPORT = 1000;
const MAX_PRICE = 100000000;
// A stable empty list, so omitting a prop does not change identity on every render.
const NO_OBSTACLES: PlacedStall[] = [];

const ISSUE_TEXT: Record<CodeIssue, string> = {
  empty: "Needs a code",
  "too-long": "Code too long",
  duplicate: "Used twice in this file",
  exists: "Already used in this exhibition",
};

const TYPE_TEXT: Record<StallType, string> = { premium: "Premium", standard: "Standard", basic: "Basic", corner: "Corner", island: "Island" };

type StallType = DrawnStallInput["stallType"];

/** Something on the plan; `stallId` when it is a stall. */
type PlacedStall = Obstacle & { stallId?: string };

export interface ImportOptions {
  /** The plan picture, when the organizer also wants it as the plan background. */
  background?: File;
  /** Metres per canvas unit, when the file states its units and the plan has no scale yet. */
  scaleMetresPerUnit?: number;
  /** Stalls the exhibition already has, to put on this plan or move on it. */
  placeExisting: StallPlacement[];
}

interface ImportVectorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Every stall of the exhibition: a stall in the file with the same code is that stall, not a new one. */
  existingStalls: ExistingStall[];
  /** Stalls already on the plan (canvas units), shown faintly on the preview so an overlap can be seen. */
  existingBoxes?: PlacedStall[];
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

export function ImportVectorDialog({ open, onOpenChange, existingStalls, existingBoxes = NO_OBSTACLES, elementBoxes = NO_OBSTACLES, canvasWidth, canvasHeight, pending, canSetBackground = false, hasBackground = false, needsScale = false, onSubmit }: ImportVectorDialogProps) {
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
  // Stalls picked as a group (dragged over on the preview), to change together.
  const [group, setGroup] = useState<ReadonlySet<string>>(new Set());
  // Stalls with a type or price of their own, instead of the ones for all.
  const [ownValues, setOwnValues] = useState<Record<string, OwnValues>>({});
  // Stalls of the file that are already on this plan stay where they are unless the organizer wants the file's positions.
  const [moveExisting, setMoveExisting] = useState(false);
  // Existing stalls given to boxes without a number, by box. Fixed when the option is ticked, so correcting or unticking
  // one box never gives another box a different stall.
  const [handedOut, setHandedOut] = useState<Map<string, string> | null>(null);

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
  const byCode = useMemo(() => indexByCode(existingStalls), [existingStalls]);
  const existingCodes = useMemo(() => existingStalls.map((s) => s.code).filter((code): code is string => !!code), [existingStalls]);
  const unplacedCodes = useMemo(() => Array.from(byCode.values()).filter((s) => s.place === "unplaced" && !s.onLivePlan).map((s) => s.code!).sort(compareStallCodes), [byCode]);
  const fileLabels = useMemo(() => assignLabels(candidates, entities ?? []), [candidates, entities]);
  // The existing stalls left to hand out (the file or the organizer has not named them already).
  const spareCodes = useMemo(() => {
    const named = new Set([...fileLabels.values(), ...Object.values(codeEdits)].map((code) => code.trim().toLowerCase()));
    return unplacedCodes.filter((code) => !named.has(code.trim().toLowerCase()));
  }, [unplacedCodes, fileLabels, codeEdits]);
  const generated = useMemo(
    () => (entities ? assignCodes(candidates, new Map([...(handedOut ?? []), ...fileLabels]), existingCodes, codePrefix.trim().slice(0, 20), Number(codeStart)) : new Map<string, string>()),
    [candidates, entities, fileLabels, handedOut, existingCodes, codePrefix, codeStart]
  );
  // What happens to each stall of the file: created, or matched by its code to a stall that exists.
  const actions = useMemo(
    () => new Map(candidates.map((c) => [c.id, actionFor(codeEdits[c.id] ?? generated.get(c.id) ?? "", byCode, moveExisting)])),
    [candidates, codeEdits, generated, byCode, moveExisting]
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
  // A stall that moves frees its old place.
  const staying = useMemo(() => {
    const moving = new Set<string | undefined>(candidates.filter((c) => !excluded.has(c.id)).map((c) => actions.get(c.id)).map((a) => (a?.kind === "move" ? a.stallId : undefined)));
    return existingBoxes.filter((b) => !b.stallId || !moving.has(b.stallId));
  }, [existingBoxes, candidates, excluded, actions]);
  const taken = useMemo(() => [...staying, ...elementBoxes].map(visualBounds), [staying, elementBoxes]);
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
    () => placedStalls.map((s) => ({ ...s, code: codeEdits[s.id] ?? generated.get(s.id) ?? "", include: !excluded.has(s.id), action: actions.get(s.id)! })),
    [placedStalls, generated, codeEdits, excluded, actions]
  );
  const included = rows.filter((r) => r.include);
  const overlapping = useMemo(() => overlappingBoxes(rows.filter((r) => r.include && r.action.kind !== "stay"), taken), [rows, taken]);
  // An existing stall can be used again here; only a code that belongs to another hall is refused.
  const issues = useMemo(() => codeIssues(included.map((r) => ({ id: r.id, code: r.code })), included.filter((r) => r.action.kind === "elsewhere").map((r) => r.code)), [included]);
  const counts = countActions(included.map((r) => r.action));
  // Counted over every stall of the file, so the option does not disappear once it is used.
  const onThisPlan = included.filter((r) => r.action.kind === "stay" || r.action.kind === "move").length;
  const inexact = candidates.filter((c) => !c.exact).length;
  const priceValue = price.trim() === "" ? NaN : Number(price);

  const problem = !entities
    ? null
    : included.length === 0
      ? "Select at least one stall to import."
      : included.length - counts.stay > MAX_IMPORT
        ? `Import at most ${MAX_IMPORT} stalls at a time. Untick some or choose fewer layers.`
        : issues.size > 0
          ? `Fix ${issues.size} stall ${issues.size === 1 ? "code" : "codes"} marked in red.`
          : included.length === counts.stay
            ? "Nothing to import: the ticked stalls are already on this plan. To use the file's positions, tick the option to move them."
            : counts.create === 0
              ? null // Existing stalls keep their own price.
              : included.every((r) => r.action.kind !== "new" || ownValues[r.id]?.price !== undefined)
                ? null // Every new stall was given its own price.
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
    setHandedOut(null);
  }
  // Share of the chosen stalls that got their code from text in the PDF (not from reading the picture); when most did not, the numbers can be read from the picture.
  const labelledShare = useMemo(() => (entities && candidates.length > 0 ? assignLabels(candidates, entities.filter((e) => e.layer !== OCR_LAYER)).size / candidates.length : 1), [candidates, entities]);
  const pdfStallShapes = useMemo<ShapeEntity[]>(() => candidates.map((c) => ({ kind: "shape", points: cornersOf(c), layer: c.layer })), [candidates]);
  function handOutExisting(on: boolean) {
    const boxes = readingOrder(candidates).filter((c) => !excluded.has(c.id) && !fileLabels.has(c.id) && !(c.id in codeEdits));
    setHandedOut(on ? new Map(boxes.slice(0, spareCodes.length).map((c, i) => [c.id, spareCodes[i]])) : null);
  }
  function setIncluded(id: string, include: boolean) {
    setExcluded((current) => {
      const next = new Set(current);
      if (include) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  const groupRows = rows.filter((r) => group.has(r.id));
  const groupTicked = groupRows.filter((r) => r.include);
  function selectGroup(ids: string[], mode: "replace" | "add" | "toggle") {
    setGroup((current) => {
      if (mode === "replace") return new Set(ids);
      const next = new Set(current);
      ids.forEach((id) => (mode === "toggle" && next.has(id) ? next.delete(id) : next.add(id)));
      return next;
    });
  }
  function tickGroup(include: boolean) {
    setExcluded((current) => {
      const next = new Set(current);
      groupRows.forEach((r) => (include ? next.delete(r.id) : next.add(r.id)));
      return next;
    });
  }
  function numberGroup(codes: string[]) {
    const ids = new Set(groupTicked.map((r) => r.id));
    const ordered = readingOrder(candidates.filter((c) => ids.has(c.id)));
    setCodeEdits((current) => ({ ...current, ...Object.fromEntries(ordered.map((c, i) => [c.id, codes[i]])) }));
  }
  function setGroupValues(values: OwnValues | null) {
    setOwnValues((current) => {
      const next = { ...current };
      for (const r of values ? groupTicked : groupRows) {
        if (values) next[r.id] = { ...next[r.id], ...values };
        else delete next[r.id];
      }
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
  const moveLabel = `Move the ${onThisPlan} already on this plan to where the file shows ${onThisPlan === 1 ? "it" : "them"}`;
  const unplacedLabel = `For boxes without a number, first use your ${spareCodes.length} ${spareCodes.length === 1 ? "stall" : "stalls"} not on a plan yet`;
  const withoutNumber = rows.filter((r) => r.include && !labelled.has(r.id) && !(r.id in codeEdits)).length;
  const newToFix = filter?.kind !== "fix" || Array.from(issues.keys()).some((id) => !filter.ids.has(id));
  const shownRows = filter ? rows.filter((r) => filter.ids.has(r.id)) : rows;
  const previewBoxes: PreviewBox[] = rows.map(({ id, code, x, y, width, height, rotation, include, action }) => ({
    id,
    code,
    x,
    y,
    width,
    height,
    rotation,
    state: !include
      ? "out"
      : issues.has(id)
        ? "fix"
        : action.kind === "stay"
          ? "stay"
          : filter?.kind === "check" && toCheck.has(id)
            ? "check"
            : action.kind === "new"
              ? "new"
              : "existing",
  }));
  const obstacles = useMemo(() => [...staying, ...elementBoxes], [staying, elementBoxes]);
  const previewPicture = useMemo(() => {
    if (!previewUrl || !parsedMeta.frame) return null;
    const width = parsedMeta.frame.width * fitted.scale;
    const height = parsedMeta.frame.height * fitted.scale;
    const whole = { x: (canvasWidth - width) / 2, y: (canvasHeight - height) / 2, width, height };
    const { x, y, width: w, height: h } = placement ? placeBox(whole, placement) : whole;
    return { url: previewUrl, x, y, width: w, height: h };
  }, [previewUrl, parsedMeta.frame, fitted.scale, canvasWidth, canvasHeight, placement]);

  // Clicking a box on the preview brings its row into view, ready to be renamed. A new object each time, so the same box can be clicked again.
  const listRef = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<{ id: string } | null>(null);
  function showInList(id: string) {
    if (filter && !filter.ids.has(id)) setFilter(null);
    setPicked({ id });
  }
  useEffect(() => {
    if (!picked) return;
    const row = Array.from(listRef.current?.children ?? []).find((el) => (el as HTMLElement).dataset.row === picked.id);
    row?.scrollIntoView({ block: "nearest" });
    row?.querySelector<HTMLInputElement>("input[data-code]")?.focus({ preventScroll: true });
  }, [picked]);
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
    setMoveExisting(false);
    setHandedOut(null);
    setGroup(new Set());
    setOwnValues({});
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
      included.filter((r) => r.action.kind === "new").map((r) => ({
        code: r.code.trim(),
        stallType: ownValues[r.id]?.stallType ?? stallType,
        size: typedSize?.kind === "label" ? typedSize.label : sizes.get(r.id),
        price: ownValues[r.id]?.price ?? priceValue,
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        rotation: r.rotation,
      })),
      {
        background: useAsBackground && picture && !backgroundBlock ? picture : undefined,
        scaleMetresPerUnit: planScale,
        placeExisting: included.flatMap((r) =>
          r.action.kind === "place" || r.action.kind === "move" ? [{ stallId: r.action.stallId, x: r.x, y: r.y, width: r.width, height: r.height, rotation: r.rotation }] : []
        ),
      }
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl max-h-[90vh] max-sm:max-h-[90dvh] overflow-y-auto">
        <form noValidate onSubmit={handleSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Import stalls from a plan file</DialogTitle>
            <DialogDescription>
              Choose an SVG, DXF, image or PDF of the plan. Stalls are detected, you review and fix them, and only then are they created on this draft. A stall you already have, matched by its number, is used again. The file itself is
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
                  {importSummary(counts)}
                  {review.problems === 0 && review.autoNamed === 0 && counts.create + counts.place + counts.move > 0 ? ". Everything looks ready." : "."}
                </p>
                <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                  <li className="text-muted-foreground">{review.ready} named from the plan or by you</li>
                  {review.autoNamed > 0 && <li className="text-warning-ink">{review.autoNamed} named automatically: check the numbers</li>}
                  {counts.place > 0 && <li className="text-muted-foreground">{counts.place} from your stall list, keeping price, type, size and bookings</li>}
                  {counts.stay > 0 && <li className="text-muted-foreground">{counts.stay} already on this plan, not moved</li>}
                  {review.problems > 0 && <li className="text-destructive">{review.problems} need fixing before you can create</li>}
                  {review.unticked > 0 && <li className="text-muted-foreground">{review.unticked} left out</li>}
                </ul>
                {onThisPlan > 0 && (
                  <div className="flex items-center gap-2">
                    <Checkbox id="import-move-existing" aria-label={moveLabel} checked={moveExisting} disabled={pending} onCheckedChange={(checked) => setMoveExisting(checked === true)} />
                    <Label htmlFor="import-move-existing" className="text-sm font-normal">
                      {moveLabel}
                    </Label>
                  </div>
                )}
                {((spareCodes.length > 0 && withoutNumber > 0) || handedOut) && (
                  <div className="flex items-center gap-2">
                    <Checkbox id="import-use-unplaced" aria-label={unplacedLabel} checked={!!handedOut} disabled={pending} onCheckedChange={(checked) => handOutExisting(checked === true)} />
                    <Label htmlFor="import-use-unplaced" className="text-sm font-normal">
                      {unplacedLabel}
                    </Label>
                  </div>
                )}
                {(toCheck.size > 0 || filter) && (
                  <div className="flex flex-wrap gap-2">
                    {issues.size > 0 && newToFix && (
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

              <div className="grid gap-4 md:grid-cols-5">
                <div className="space-y-1.5 md:col-span-3">
                  <ImportPreview
                    boxes={previewBoxes}
                    obstacles={obstacles}
                    picture={previewPicture}
                    canvasWidth={canvasWidth}
                    canvasHeight={canvasHeight}
                    label={`Preview of ${included.length} stalls to import`}
                    hovered={hovered}
                    onHover={setHovered}
                    onPick={showInList}
                    group={group}
                    onSelect={selectGroup}
                  />
                  <p className="text-xs text-muted-foreground">
                    {included.length} of {rows.length} stalls selected, scaled to fit this plan. Click a box to find it in the list, where you can rename it or leave it out. Drag over several to change them together.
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

                <div className="space-y-1.5 md:col-span-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label>Stalls</Label>
                    <div className="flex flex-wrap gap-1">
                      <Button type="button" variant="ghost" size="sm" className="h-9 px-3 text-xs sm:h-7 sm:px-2" disabled={shownRows.length === 0} onClick={() => selectGroup(shownRows.map((r) => r.id), "replace")}>
                        Group all shown
                      </Button>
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
                  {groupRows.length > 0 && (
                    <ImportGroupBar
                      count={groupRows.length}
                      ticked={groupTicked.length}
                      existing={groupTicked.filter((r) => r.action.kind !== "new" && r.action.kind !== "elsewhere").length}
                      hasOwnValues={groupRows.some((r) => r.id in ownValues)}
                      maxPrice={MAX_PRICE}
                      disabled={pending || readingNumbers}
                      onTick={tickGroup}
                      onNumber={numberGroup}
                      onValues={setGroupValues}
                      onClear={() => setGroup(new Set())}
                    />
                  )}
                  {/* "relative" keeps the tick boxes' hidden inputs inside this list; without it they stretch the whole dialog. */}
                  <div ref={listRef} className="relative sm:max-h-96 sm:overflow-y-auto rounded-lg border border-border divide-y divide-border">
                    {filter && shownRows.length === 0 && <p className="p-3 text-xs text-muted-foreground">Nothing left to check.</p>}
                    {shownRows.map((r) => {
                      const issue = r.include ? issues.get(r.id) : undefined;
                      return (
                        <div
                          key={r.id}
                          data-row={r.id}
                          // On a phone the row must clear the Create button that stays on screen.
                          className={cn("flex items-center gap-2 p-2 max-sm:scroll-mb-28", group.has(r.id) && "bg-primary/10", hovered === r.id && "bg-muted")}
                          onMouseEnter={() => setHovered(r.id)}
                          onMouseLeave={() => setHovered((current) => (current === r.id ? null : current))}
                          onFocus={() => setHovered(r.id)}
                          onBlur={() => setHovered((current) => (current === r.id ? null : current))}
                        >
                          <Checkbox
                            checked={r.include}
                            aria-label={`Import stall ${r.code || "without a code"}`}
                            onCheckedChange={(checked) => setIncluded(r.id, checked === true)}
                          />
                          <Input
                            data-code
                            value={r.code}
                            maxLength={80}
                            aria-label="Stall code"
                            aria-invalid={!!issue}
                            className={cn("h-8 flex-1", issue && "border-destructive")}
                            onChange={(e) => setCodeEdits((current) => ({ ...current, [r.id]: e.target.value }))}
                            // Enter ends the renaming; it must not create the whole import.
                            onKeyDown={(e) => {
                              if (e.key === "Enter") e.preventDefault();
                            }}
                          />
                          {issue && <span className="text-xs text-destructive w-36 shrink-0">{issue === "exists" && r.action.kind === "elsewhere" && r.action.hall ? `Already used in ${r.action.hall}` : ISSUE_TEXT[issue]}</span>}
                          {!issue && r.include && r.action.kind !== "new" && (
                            <span className="text-xs text-muted-foreground w-36 shrink-0">{r.action.kind === "place" ? "Existing stall, placed here" : r.action.kind === "move" ? "Existing stall, moved here" : "Stays where it is"}</span>
                          )}
                          {!issue && r.include && r.action.kind === "new" && ownValues[r.id] && (
                            <span className="text-xs text-muted-foreground w-36 shrink-0">
                              {[ownValues[r.id].stallType && TYPE_TEXT[ownValues[r.id].stallType!], ownValues[r.id].price !== undefined && `₹${ownValues[r.id].price!.toLocaleString("en-IN")}`].filter(Boolean).join(", ")}
                            </span>
                          )}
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
              {pending ? (counts.create > 0 ? "Creating..." : "Saving...") : importButtonLabel(counts)}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
