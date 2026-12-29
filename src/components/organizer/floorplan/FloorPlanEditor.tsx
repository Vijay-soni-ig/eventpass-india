import { compareStallCodes } from "@/lib/stallCodes";
import { useEffect, useMemo, useRef, useState } from "react";
import { STALL_LEGEND_SWATCH, STALL_STATUS_FILL } from "@/components/floorplan/stallStatusPalette";
import {
  Plus,
  Trash2,
  Rocket,
  ChevronsUp,
  ChevronsDown,
  ZoomIn,
  ZoomOut,
  Maximize,
  Grid3x3,
  LayoutGrid,
  Pencil,
  ImagePlus,
  Check,
  Boxes,
  BoxSelect,
  AlignStartVertical,
  AlignCenterVertical,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignCenterHorizontal,
  AlignEndHorizontal,
  AlignHorizontalSpaceBetween,
  AlignVerticalSpaceBetween,
  Undo2,
  Redo2,
  Copy,
  ClipboardPaste,
  Magnet,
  PencilRuler,
  FileUp,
} from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Progress } from "@/components/ui/progress";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn, resolveAssetUrl } from "@/lib/utils";
import { ApiError } from "@/lib/apiClient";
import { bookedStallsMissing, listCodes } from "@/lib/floorPlanPage";
import type { Stall, StallStatus } from "@/types/exhibitor";
import {
  useFloorPlans,
  useFloorPlan,
  useCloneFloorPlan,
  useAddFloorPlanObject,
  useBulkAddFloorPlanObjects,
  useBulkUpdateFloorPlanObjects,
  useBulkDeleteFloorPlanObjects,
  useGenerateStalls,
  useDrawStalls,
  useUndoDrawStalls,
  useUpdateFloorPlanObject,
  useDeleteFloorPlanObject,
  usePublishFloorPlan,
  type FloorPlan,
  type FloorPlanObject,
  type FloorPlanElement,
  type BulkObjectUpdate,
  type DrawnStallInput,
  type StallPlacement,
} from "@/hooks/organizer/useFloorPlanLayout";
import { GenerateStallsDialog, type GenerateStallsValues } from "./GenerateStallsDialog";
import { DrawStallDialog, type DrawStallValues } from "./DrawStallDialog";
import { ImportVectorDialog, type ImportOptions } from "./ImportVectorDialog";
import type { ExistingStall } from "./importMatch";
import { BackgroundPanel } from "./BackgroundPanel";
import { ScalePanel } from "./ScalePanel";
import { ShortcutsDialog } from "./ShortcutsDialog";
import { buildClipboard, loadClipboard, planPaste, saveClipboard, type StallClipboard } from "./stallClipboard";
import { formatArea, readScale, sizeLabelFromScale, stallAreaSqm } from "@/lib/planScale";
import { useBackgroundSettings } from "./useBackgroundSettings";
import { FloorPlanBackground, type BackgroundFit } from "@/components/floorplan/FloorPlanBackground";
import { useEventSessions } from "@/hooks/organizer/useEventSessions";
import { roomsOf } from "@/lib/stageSchedule";
import { ElementPalette } from "./ElementPalette";
import { ElementPanel } from "./ElementPanel";
import { MobileElementList } from "./MobileElementList";
import { useElementsEditor } from "./useElementsEditor";
import { FloorPlanElementShape } from "@/components/floorplan/FloorPlanElementShape";
import { ELEMENT_LAYER_Z_INDEX, elementName } from "@/components/floorplan/floorPlanElements";
import {
  diffFields,
  pickFields,
  toHistoryItem,
  useFloorPlanHistory,
  type HistoryCommand,
  type HistoryPatch,
} from "./useFloorPlanHistory";
import {
  ALIGN_LABELS,
  alignBoxes,
  alignmentSnap,
  gridStepFor,
  boundsOf,
  clampRange,
  distributeBoxes,
  intersects,
  findFreeSpot,
  layoutUnmapped,
  round2,
  snapToGrid,
  type AlignMode,
  type DistributeAxis,
  type Guides,
} from "./floorPlanGeometry";

/** A stall placed in another hall. */
export interface StallElsewhere {
  code: string | null;
  hall: string;
}
const NONE_ELSEWHERE: StallElsewhere[] = [];

interface FloorPlanEditorProps {
  exhibitionId: string;
  stalls: Stall[];
  canEdit: boolean;
  /** Uploads a new background image onto the draft; omitted when the user cannot manage stalls. */
  onReplaceBackground?: ReplaceBackground;
  replacingBackground?: boolean;
  /** Whether the user may create stalls (enables "Generate stalls"). */
  canManageStalls?: boolean;
  /** The hall being edited. Omit for an exhibition that has not been split into halls. */
  hallId?: string;
  /** Codes of every stall in the exhibition (a code must be unique across halls); defaults to `stalls`. */
  allStallCodes?: string[];
  /** Stalls this hall cannot use because another hall already has them, with that hall's name. */
  stallsElsewhere?: StallElsewhere[];
  /** The exhibition's event, whose session rooms a stage can be linked to. */
  eventId?: string | null;
}

// Mirrors the stall-status color convention already used in StallFloorPlan.tsx
// so the organizer editor and the public map read the same visual language.
const STATUS_STYLES: Record<StallStatus, string> = STALL_STATUS_FILL;

const NUDGE_STEP = 5;
const NUDGE_STEP_LARGE = 20;
const COMMIT_DEBOUNCE_MS = 400;

function toNumber(value: string | number): number {
  return typeof value === "number" ? value : Number(value);
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return fallback;
}

export function FloorPlanEditor({ exhibitionId, stalls, canEdit, canManageStalls = false, onReplaceBackground, replacingBackground, hallId, allStallCodes, stallsElsewhere = NONE_ELSEWHERE, eventId }: FloorPlanEditorProps) {
  const { data: floorPlans, isLoading: plansLoading, isError: plansError, error: plansErrorDetail, refetch: refetchPlans } =
    useFloorPlans(exhibitionId);

  // Prefer an editable draft. A published/archived plan may be the newest
  // record, but it is intentionally immutable; choosing it first can make
  // the editor appear unusable even when a draft exists.
  // Each hall has its own draft and live plan, so only this hall's plans count here.
  const hallPlans = hallId ? floorPlans?.filter((plan) => plan.hallId === hallId) : floorPlans;
  const currentPlanSummary =
    hallPlans?.find((plan) => plan.status === "draft") ??
    hallPlans?.find((plan) => plan.status === "published");

  const {
    data: detail,
    isLoading: detailLoading,
    isError: detailError,
    error: detailErrorDetail,
    refetch: refetchDetail,
  } = useFloorPlan(exhibitionId, currentPlanSummary?.id);
  // While a draft is open, the live plan says which stalls exhibitors already hold on the map.
  const livePlanSummary = currentPlanSummary?.status === "draft" ? hallPlans?.find((plan) => plan.status === "published") : undefined;
  const { data: liveDetail } = useFloorPlan(exhibitionId, livePlanSummary?.id);
  const liveStallIds = useMemo(() => new Set((liveDetail?.objects ?? []).map((o) => o.stallId)), [liveDetail]);

  if (plansLoading) return <LoadingState label="Loading floor plan..." />;
  if (plansError) {
    const message = plansErrorDetail instanceof ApiError
      ? `Unable to load this exhibition's floor plan (${plansErrorDetail.status}). ${plansErrorDetail.message}`
      : plansErrorDetail instanceof Error
        ? plansErrorDetail.message
        : "The floor plan could not be loaded.";
    return (
      <ErrorState
        title="Failed to load floor plan"
        description={message}
        onRetry={() => refetchPlans()}
      />
    );
  }

  if (!currentPlanSummary) {
    // The workspace page shows its own "create your floor plan" step before
    // this component is reached, so this is only a read-only/empty fallback.
    return (
      <EmptyState
        title="No floor plan yet"
        description="The organizer hasn't created a floor plan for this exhibition yet."
      />
    );
  }

  if (detailLoading) return <LoadingState label="Loading floor plan layout..." />;
  if (detailError || !detail) {
    const message = detailErrorDetail instanceof ApiError
      ? `Unable to load this floor plan (${detailErrorDetail.status}). ${detailErrorDetail.message}`
      : detailErrorDetail instanceof Error
        ? detailErrorDetail.message
        : "The floor plan layout could not be loaded.";
    return (
      <ErrorState
        title="Failed to load floor plan layout"
        description={message}
        onRetry={() => refetchDetail()}
      />
    );
  }

  return (
    <FloorPlanCanvasEditor
      key={detail.floorPlan.id}
      exhibitionId={exhibitionId}
      plan={detail.floorPlan}
      objects={detail.objects}
      elements={detail.elements ?? EMPTY_ELEMENTS}
      stalls={stalls}
      canEdit={canEdit}
      canManageStalls={canManageStalls}
      hasLivePlan={!!hallPlans?.some((plan) => plan.status === "published")}
      liveStallIds={liveStallIds}
      allStallCodes={allStallCodes}
      stallsElsewhere={stallsElsewhere}
      eventId={eventId}
      onReplaceBackground={onReplaceBackground}
      replacingBackground={replacingBackground}
    />
  );
}

// A stable empty list, so a plan without elements does not look "changed" on every render.
const EMPTY_ELEMENTS: FloorPlanElement[] = [];

/** How long the Undo offered after creating stalls stays on screen. */
const UNDO_WINDOW_MS = 15_000;

interface LiveObject {
  id: string;
  stallId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  zIndex: number;
  labelVisible: boolean;
}

function normalizeObjects(objects: FloorPlanObject[]): LiveObject[] {
  return objects.map((o) => ({
    id: o.id,
    stallId: o.stallId,
    x: toNumber(o.x),
    y: toNumber(o.y),
    width: toNumber(o.width),
    height: toNumber(o.height),
    rotation: toNumber(o.rotation),
    zIndex: o.zIndex,
    labelVisible: o.labelVisible,
  }));
}

function computeDefaultPosition(
  index: number,
  canvasWidth: number,
  canvasHeight: number
): { x: number; y: number; width: number; height: number } {
  const width = Math.min(100, canvasWidth);
  const height = Math.min(100, canvasHeight);
  const gap = 20;
  const cols = Math.max(1, Math.floor(canvasWidth / (width + gap)));
  const col = index % cols;
  const row = Math.floor(index / cols);
  const x = Math.min(col * (width + gap), Math.max(0, canvasWidth - width));
  const y = Math.min(row * (height + gap), Math.max(0, canvasHeight - height));
  return { x, y, width, height };
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;
const ZOOM_STEP = 1.25;
const MAX_BULK_PLACE = 500;
// A drag shorter than this (in screen pixels) is a click, not a selection box.
const MARQUEE_MIN_PX = 4;
// Smallest rectangle (canvas px, each way) that counts as a drawn stall rather than a stray click.
const MIN_DRAWN_STALL = 20;

function arrowDelta(key: string, shiftKey: boolean): { dx: number; dy: number } | null {
  const step = shiftKey ? NUDGE_STEP_LARGE : NUDGE_STEP;
  if (key === "ArrowLeft") return { dx: -step, dy: 0 };
  if (key === "ArrowRight") return { dx: step, dy: 0 };
  if (key === "ArrowUp") return { dx: 0, dy: -step };
  if (key === "ArrowDown") return { dx: 0, dy: step };
  return null;
}

/** Uploads a picture and makes it the plan background; resolves to the new plan version, or null when it failed (already reported). */
export type ReplaceBackground = (file: File, options?: { fit?: BackgroundFit }) => Promise<number | null>;

function FloorPlanCanvasEditor({
  exhibitionId,
  plan,
  objects,
  elements,
  stalls,
  canEdit,
  canManageStalls,
  hasLivePlan,
  liveStallIds,
  allStallCodes,
  stallsElsewhere,
  eventId,
  onReplaceBackground,
  replacingBackground,
}: {
  exhibitionId: string;
  plan: FloorPlan;
  objects: FloorPlanObject[];
  elements: FloorPlanElement[];
  stalls: Stall[];
  canEdit: boolean;
  canManageStalls: boolean;
  hasLivePlan: boolean;
  /** Stalls on this hall's live plan, read while a draft is open. */
  liveStallIds: ReadonlySet<string>;
  allStallCodes?: string[];
  stallsElsewhere: StallElsewhere[];
  eventId?: string | null;
  onReplaceBackground?: ReplaceBackground;
  replacingBackground?: boolean;
}) {
  const isMobile = useIsMobile();
  const canvasWidth = toNumber(plan.canvasWidth);
  const canvasHeight = toNumber(plan.canvasHeight);
  const isDraft = plan.status === "draft";
  const isPublished = plan.status === "published";
  const editable = canEdit && isDraft;
  const resolvedBackground = plan.backgroundUrl ? resolveAssetUrl(plan.backgroundUrl) : null;

  const [localObjects, setLocalObjects] = useState<LiveObject[]>(() => normalizeObjects(objects));
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importingBackground, setImportingBackground] = useState(false);
  const appliedBackground = useRef<File | null>(null);
  // "Draw stall" mode: drag a rectangle on the plan (e.g. over the uploaded image) to create a stall there.
  const [drawMode, setDrawMode] = useState(false);
  const [drawRect, setDrawRect] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [drawnShape, setDrawnShape] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const [lastDrawn, setLastDrawn] = useState<DrawStallValues | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const [fitScale, setFitScale] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [snap, setSnap] = useState(false);
  // Snap grid: whole metres on a calibrated plan, otherwise 10 canvas units.
  const { step: gridStep, label: gridLabel } = gridStepFor(readScale(plan.scaleMetresPerUnit));
  // Smart guides: edges and centres snap to neighbouring stalls while dragging.
  const [smartGuides, setSmartGuides] = useState(true);
  const smartGuidesRef = useRef(true);
  smartGuidesRef.current = smartGuides;
  const [guides, setGuides] = useState<Guides | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [clipboard, setClipboard] = useState<StallClipboard | null>(() => loadClipboard());
  const pasteCount = useRef(0);
  const scale = fitScale * zoom;

  // The latest values, readable from window-level drag listeners and debounced
  // timers that were created in an earlier render. The object and selection
  // refs are written together with their state (see updateLocal / selectIds)
  // so a mouseup that lands right after a mousemove never reads stale data.
  const localObjectsRef = useRef(localObjects);
  const selectedIdsRef = useRef<string[]>([]);
  const versionRef = useRef(plan.version);
  useEffect(() => {
    // Undo/redo advance the ref as operations finish; never let a slower refetch move it back.
    versionRef.current = Math.max(versionRef.current, plan.version);
  }, [plan.version]);

  const background = useBackgroundSettings({ exhibitionId, plan, editable, versionRef });

  function updateLocal(fn: (prev: LiveObject[]) => LiveObject[]) {
    const next = fn(localObjectsRef.current);
    localObjectsRef.current = next;
    setLocalObjects(next);
  }

  function selectIds(ids: string[]) {
    selectedIdsRef.current = ids;
    setSelectedIds(ids);
    // Stalls and plan elements are never selected together.
    if (ids.length > 0) elementsEditor.deselect();
  }

  // Stalls just created (imported, pasted) are selected as soon as the refreshed plan has them, so they can be moved together.
  const selectWhenPlaced = useRef<Set<string> | null>(null);
  useEffect(() => {
    const wanted = selectWhenPlaced.current;
    if (!wanted || wanted.size === 0) return;
    const placed = localObjects.filter((o) => wanted.has(o.stallId));
    // Moved stalls were on the plan before; wait until the new ones are there too.
    if (placed.length < wanted.size) return;
    selectWhenPlaced.current = null;
    selectIds(placed.map((o) => o.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- selectIds only sets state and refs
  }, [localObjects]);

  useEffect(() => {
    const next = normalizeObjects(objects);
    localObjectsRef.current = next;
    setLocalObjects(next);
  }, [objects]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateScale = () => {
      // 32px = the p-4 padding around the canvas inside the scroll container.
      const available = el.clientWidth - 32;
      if (available > 0) setFitScale(Math.min(1, available / canvasWidth));
    };
    updateScale();
    const observer = new ResizeObserver(updateScale);
    observer.observe(el);
    return () => observer.disconnect();
  }, [canvasWidth, isMobile]);

  const addObject = useAddFloorPlanObject(exhibitionId, plan.id);
  const bulkAddObjects = useBulkAddFloorPlanObjects(exhibitionId, plan.id);
  const bulkUpdateObjects = useBulkUpdateFloorPlanObjects(exhibitionId, plan.id);
  const bulkDeleteObjects = useBulkDeleteFloorPlanObjects(exhibitionId, plan.id);
  const generateStalls = useGenerateStalls(exhibitionId, plan.id);
  const drawStalls = useDrawStalls(exhibitionId, plan.id);
  const undoDrawStalls = useUndoDrawStalls(exhibitionId, plan.id);
  const updateObject = useUpdateFloorPlanObject(exhibitionId, plan.id);
  const deleteObject = useDeleteFloorPlanObject(exhibitionId, plan.id);
  const publishPlan = usePublishFloorPlan(exhibitionId, plan.id);
  const cloneFloorPlan = useCloneFloorPlan(exhibitionId);

  const stallById = useMemo(() => new Map(stalls.map((s) => [s.id, s])), [stalls]);
  const mappedStallIds = useMemo(() => new Set(objects.map((o) => o.stallId)), [objects]);
  const unmappedStalls = useMemo(
    () =>
      stalls
        .filter((s) => !mappedStallIds.has(s.id))
        .sort((a, b) => compareStallCodes(a.code, b.code)),
    [stalls, mappedStallIds]
  );
  // A stall code is unique across the whole exhibition, not just this hall.
  const existingCodes = useMemo(
    () => allStallCodes ?? stalls.map((s) => s.code).filter((c): c is string => !!c),
    [allStallCodes, stalls]
  );
  const placedCount = stalls.length - unmappedStalls.length;
  const stallsInOtherHalls = stallsElsewhere.length;
  // The import matches the stalls of a file to these by code.
  const existingStalls = useMemo<ExistingStall[]>(
    () => [
      ...stalls.map((s) => ({ id: s.id, code: s.code, place: mappedStallIds.has(s.id) ? ("here" as const) : ("unplaced" as const), onLivePlan: liveStallIds.has(s.id) })),
      ...stallsElsewhere.map((s) => ({ code: s.code, place: "elsewhere" as const, hall: s.hall })),
    ],
    [stalls, mappedStallIds, stallsElsewhere, liveStallIds]
  );

  const selectedObjects = localObjects.filter((o) => selectedIds.includes(o.id));
  const selected = selectedObjects.length === 1 ? selectedObjects[0] : null;

  const groupTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Arrow-key nudges are saved in one debounced burst, which is also one undo step.
  const nudgeIds = useRef<Set<string>>(new Set());
  const nudgeBefore = useRef<Map<string, LiveObject>>(new Map());

  const history = useFloorPlanHistory({
    exhibitionId,
    floorPlanId: plan.id,
    versionRef,
    onApplied: () => {
      selectIds([]);
      elementsEditor.deselect();
    },
  });

  const elementsEditor = useElementsEditor({
    exhibitionId,
    floorPlanId: plan.id,
    elements,
    editable,
    canvasWidth,
    canvasHeight,
    scale,
    snap,
    versionRef,
    containerRef,
    record: history.record,
    onSelectElement: () => {
      selectedIdsRef.current = [];
      setSelectedIds([]);
    },
  });
  // Asked for only once a stage is drawn. Without an answer (no access, no event) the stage form leaves rooms out.
  const { data: sessionsData } = useEventSessions(eventId ?? undefined, elementsEditor.localElements.some((element) => element.type === "stage"));
  const sessionRooms = useMemo(
    () => sessionsData && { names: roomsOf(sessionsData.sessions.filter((session) => session.status !== "CANCELLED")), complete: sessionsData.total <= sessionsData.sessions.length },
    [sessionsData]
  );
  const deselectElement = elementsEditor.deselect;

  function stallLabel(stallId: string): string {
    return stallById.get(stallId)?.code ?? stallId.slice(0, 6);
  }

  function moveLabel(objs: Array<{ stallId: string }>): string {
    return objs.length === 1 ? `Move stall ${stallLabel(objs[0].stallId)}` : `Move ${objs.length} stalls`;
  }

  function editLabel(keys: string[], stallId: string): string {
    const name = `stall ${stallLabel(stallId)}`;
    const has = (k: string) => keys.includes(k);
    const moves = has("x") || has("y");
    const resizes = has("width") || has("height");
    if (moves && !resizes && keys.length <= 2) return `Move ${name}`;
    if (resizes && !moves && keys.length <= 2) return `Resize ${name}`;
    if (keys.length === 1 && has("rotation")) return `Rotate ${name}`;
    if (keys.length === 1 && has("labelVisible")) return `Change label on ${name}`;
    if (keys.length === 1 && has("zIndex")) return `Change stacking of ${name}`;
    return `Edit ${name}`;
  }

  // `before` is what the stall looked like before this change. Callers that have already
  // updated local state (drag, properties panel) must pass it; others read it from state.
  function commitObject(id: string, patch: Partial<LiveObject>, before?: Partial<LiveObject>) {
    const current = localObjectsRef.current.find((o) => o.id === id);
    const prior = before ?? current;
    updateObject.mutate(
      { objectId: id, expectedVersion: versionRef.current, ...patch },
      {
        onSuccess: () => {
          if (!current || !prior) return;
          const keys = diffFields(prior, patch);
          if (keys.length === 0) return;
          history.record({
            label: editLabel(keys, current.stallId),
            undo: [{ type: "update", patches: [{ stallId: current.stallId, ...pickFields(prior, keys) }] }],
            redo: [{ type: "update", patches: [{ stallId: current.stallId, ...pickFields(patch, keys) }] }],
          });
        },
        onError: (err) => {
          toast.error(errorMessage(err, "Floor plan changed. Refreshing the editor."));
        },
      }
    );
  }

  function buildUpdateCommand(label: string, updates: BulkObjectUpdate[], before: Map<string, LiveObject>): HistoryCommand | null {
    const undoPatches: HistoryPatch[] = [];
    const redoPatches: HistoryPatch[] = [];
    for (const { objectId, ...after } of updates) {
      const prior = before.get(objectId);
      if (!prior) continue;
      const keys = diffFields(prior, after);
      if (keys.length === 0) continue;
      undoPatches.push({ stallId: prior.stallId, ...pickFields(prior, keys) });
      redoPatches.push({ stallId: prior.stallId, ...pickFields(after, keys) });
    }
    if (undoPatches.length === 0) return null;
    return { label, undo: [{ type: "update", patches: undoPatches }], redo: [{ type: "update", patches: redoPatches }] };
  }

  async function sendBulkUpdate(updates: BulkObjectUpdate[], label?: string, before?: Map<string, LiveObject>) {
    const command = label && before ? buildUpdateCommand(label, updates, before) : null;
    try {
      await bulkUpdateObjects.mutateAsync({ expectedVersion: versionRef.current, updates });
      if (command) history.record(command);
    } catch (err) {
      toast.error(errorMessage(err, "Floor plan changed. Refreshing the editor."));
    }
  }

  async function commitNudge() {
    if (groupTimer.current) {
      clearTimeout(groupTimer.current);
      groupTimer.current = null;
    }
    const ids = nudgeIds.current;
    const before = nudgeBefore.current;
    nudgeIds.current = new Set();
    nudgeBefore.current = new Map();
    const moved = localObjectsRef.current.filter((o) => ids.has(o.id));
    if (moved.length === 0) return;
    await sendBulkUpdate(
      moved.map((o) => ({ objectId: o.id, x: round2(o.x), y: round2(o.y) })),
      moveLabel(moved),
      before
    );
  }

  function scheduleNudgeCommit() {
    if (groupTimer.current) clearTimeout(groupTimer.current);
    groupTimer.current = setTimeout(() => {
      void commitNudge();
    }, COMMIT_DEBOUNCE_MS);
  }

  useEffect(() => {
    const group = groupTimer;
    return () => {
      if (group.current) clearTimeout(group.current);
    };
  }, []);

  // A pending arrow-key nudge must be saved (and recorded) before undo/redo reads the plan.
  async function handleUndo() {
    await commitNudge();
    await elementsEditor.flushNudge();
    await history.undo();
  }

  async function handleRedo() {
    await commitNudge();
    await elementsEditor.flushNudge();
    await history.redo();
  }

  function applyBulkUpdates(updates: BulkObjectUpdate[], label: string) {
    if (updates.length === 0) return;
    const before = new Map(localObjectsRef.current.map((o) => [o.id, o]));
    const byId = new Map(updates.map((u) => [u.objectId, u]));
    updateLocal((prev) =>
      prev.map((o) => {
        const u = byId.get(o.id);
        return u ? { ...o, x: u.x ?? o.x, y: u.y ?? o.y, width: u.width ?? o.width, height: u.height ?? o.height } : o;
      })
    );
    void sendBulkUpdate(updates, label, before);
  }

  function handleAlign(mode: AlignMode) {
    const patches = alignBoxes(selectedObjects, mode);
    if (patches.length === 0) {
      toast.message("Those stalls are already aligned");
      return;
    }
    applyBulkUpdates(patches.map((p) => ({ objectId: p.id, x: p.x, y: p.y })), ALIGN_LABELS[mode]);
  }

  function handleDistribute(axis: DistributeAxis) {
    const patches = distributeBoxes(selectedObjects, axis);
    if (patches.length === 0) {
      toast.message("Those stalls are already evenly spaced");
      return;
    }
    applyBulkUpdates(patches.map((p) => ({ objectId: p.id, x: p.x, y: p.y })), "Space stalls evenly");
  }

  function handleAddStall(stall: Stall) {
    // The first free spot from the top-left, so a stall never lands on another stall or on an
    // aisle/label; the old grid position is only the fallback when the plan is completely full.
    const base = computeDefaultPosition(objects.length, canvasWidth, canvasHeight);
    const spot = findFreeSpot(base.width, base.height, [...localObjects, ...elementsEditor.localElements], canvasWidth, canvasHeight);
    const { x, y, width, height } = spot ? { ...base, ...spot } : base;
    addObject.mutate(
      { expectedVersion: versionRef.current, stallId: stall.id, x, y, width, height },
      {
        onSuccess: (created) => {
          selectIds([created.id]);
          history.record({
            label: `Place stall ${stall.code ?? stall.id.slice(0, 6)}`,
            undo: [{ type: "remove", stallIds: [stall.id] }],
            redo: [{ type: "add", items: [{ stallId: stall.id, x, y, width, height, rotation: 0, zIndex: 0, labelVisible: true }] }],
          });
          toast.success(`Placed stall ${stall.code ?? stall.id.slice(0, 6)}. Drag it into position.`);
        },
        onError: (err) => toast.error(errorMessage(err, "Failed to map stall")),
      }
    );
  }

  function handlePlaceAll() {
    const batch = unmappedStalls.slice(0, MAX_BULK_PLACE);
    const slots = layoutUnmapped(batch.length, canvasWidth, canvasHeight, localObjects, elementsEditor.localElements);
    if (!slots) {
      toast.error("There isn't enough free space on the canvas (aisles and other plan elements count as taken). Place the remaining stalls one by one, or remove some from the map.");
      return;
    }
    bulkAddObjects.mutate(
      {
        expectedVersion: versionRef.current,
        objects: batch.map((stall, i) => ({
          stallId: stall.id,
          x: slots[i].x,
          y: slots[i].y,
          width: slots[i].size,
          height: slots[i].size,
        })),
      },
      {
        onSuccess: (result) => {
          history.record({
            label: `Place ${result.created} stalls`,
            undo: [{ type: "remove", stallIds: batch.map((stall) => stall.id) }],
            redo: [
              {
                type: "add",
                items: batch.map((stall, i) => ({
                  stallId: stall.id,
                  x: slots[i].x,
                  y: slots[i].y,
                  width: slots[i].size,
                  height: slots[i].size,
                  rotation: 0,
                  zIndex: 0,
                  labelVisible: true,
                })),
              },
            ],
          });
          const rest = unmappedStalls.length - result.created;
          toast.success(
            rest > 0
              ? `Placed ${result.created} stalls. ${rest} more can be placed in another pass.`
              : `Placed ${result.created} stalls. Drag them into position on the plan.`
          );
        },
        onError: (err) => toast.error(errorMessage(err, "Failed to place stalls")),
      }
    );
  }

  // The message after stalls are created offers Undo for a while: it deletes exactly those stalls, and only if nothing else
  // has been done to the plan since (the server checks the plan version) and none of them has been booked. Existing stalls
  // that were placed or moved are taken off the plan or put back, never deleted.
  function toastWithUndo(message: string, result: { version: number; stallIds?: string[]; placedStallIds?: string[]; moved?: StallPlacement[]; scaleSet?: boolean }, undoneNote?: string) {
    const stallIds = result.stallIds ?? [];
    const unplaceStallIds = result.placedStallIds ?? [];
    const restore = result.moved ?? [];
    toast.success(message, {
      duration: UNDO_WINDOW_MS,
      action:
        stallIds.length + unplaceStallIds.length + restore.length === 0
          ? undefined
          : {
              label: "Undo",
              onClick: () =>
                undoDrawStalls.mutate(
                  { expectedVersion: result.version, stallIds, unplaceStallIds, restore, clearScale: result.scaleSet },
                  {
                    onSuccess: (done) => {
                      selectWhenPlaced.current = null;
                      selectIds([]);
                      const parts = [
                        done.removed > 0 && `${done.removed} ${done.removed === 1 ? "stall" : "stalls"} removed`,
                        done.unplaced > 0 && `${done.unplaced} existing taken off the plan`,
                        done.restored > 0 && `${done.restored} moved back`,
                      ].filter(Boolean);
                      toast.success(`Undone: ${parts.join(", ")}.${undoneNote ? ` ${undoneNote}` : ""}`);
                    },
                    onError: (err) => toast.error(errorMessage(err, "Could not undo")),
                  }
                ),
            },
    });
  }

  function handleGenerate(values: GenerateStallsValues) {
    generateStalls.mutate(
      { expectedVersion: versionRef.current, ...values },
      {
        onSuccess: (result) => {
          setGenerateOpen(false);
          selectWhenPlaced.current = new Set(result.stallIds ?? []);
          toastWithUndo(`Created and placed ${result.created} ${result.created === 1 ? "stall" : "stalls"}, selected so you can drag them into position together.`, result);
        },
        onError: (err) => toast.error(errorMessage(err, "Failed to generate stalls")),
      }
    );
  }

  function handleDrawSubmit(values: DrawStallValues) {
    if (!drawnShape) return;
    drawStalls.mutate(
      {
        expectedVersion: versionRef.current,
        stalls: [
          {
            code: values.code,
            stallType: values.stallType,
            size: values.size,
            price: values.price,
            ...drawnShape,
          },
        ],
      },
      {
        onSuccess: () => {
          setLastDrawn(values);
          setDrawnShape(null);
          toast.success(`Stall ${values.code} created and placed on the plan.`);
        },
        onError: (err) => toast.error(errorMessage(err, "Failed to create the stall")),
      }
    );
  }

  async function handleImportSubmit(stalls: DrawnStallInput[], { background: picture, scaleMetresPerUnit, placeExisting }: ImportOptions) {
    // The background goes first: Undo works only while the plan is as the import left it. A failed upload has
    // already been reported, and the stalls are still worth creating.
    // After a failed create the dialog stays open; the same picture is not uploaded again.
    if (picture && onReplaceBackground && appliedBackground.current !== picture) {
      setImportingBackground(true);
      const version = await onReplaceBackground(picture, { fit: "contain" });
      if (version !== null) {
        versionRef.current = Math.max(versionRef.current, version);
        appliedBackground.current = picture;
      }
      setImportingBackground(false);
    }
    drawStalls.mutate(
      { expectedVersion: versionRef.current, stalls, placeExisting, scaleMetresPerUnit },
      {
        onSuccess: (result) => {
          setImportOpen(false);
          const placed = result.placedStallIds ?? [];
          const moved = (result.moved ?? []).map((item) => item.stallId);
          selectWhenPlaced.current = new Set([...(result.stallIds ?? []), ...placed, ...moved]);
          const total = result.created + placed.length + moved.length;
          const reused = [placed.length > 0 && `${placed.length} placed from your stall list`, moved.length > 0 && `${moved.length} moved`].filter(Boolean).join(", ");
          toastWithUndo(`Imported ${total} ${total === 1 ? "stall" : "stalls"}${reused ? ` (${reused})` : ""}, selected on the plan so you can move them together. Review them, then publish when ready.`, result, picture && appliedBackground.current === picture ? "The new background stays." : undefined);
        },
        onError: (err) => toast.error(errorMessage(err, "Failed to import the stalls")),
      }
    );
  }

  function handleEditPublished() {
    cloneFloorPlan.mutate(plan.id, {
      onSuccess: () =>
        toast.success("Draft created. Exhibitors and visitors keep seeing the published plan until you publish your changes."),
      onError: (err) => toast.error(errorMessage(err, "Failed to create a draft")),
    });
  }

  function handleRemove(id: string) {
    const removed = localObjectsRef.current.find((o) => o.id === id);
    deleteObject.mutate({ objectId: id, expectedVersion: versionRef.current }, {
      onSuccess: () => {
        if (removed) {
          history.record({
            label: `Remove stall ${stallLabel(removed.stallId)} from map`,
            undo: [{ type: "add", items: [toHistoryItem(removed)] }],
            redo: [{ type: "remove", stallIds: [removed.stallId] }],
          });
        }
        selectIds(selectedIdsRef.current.filter((x) => x !== id));
        toast.success("Removed from floor plan");
      },
      onError: (err) => toast.error(errorMessage(err, "Failed to remove floor plan object")),
    });
  }

  function handleRemoveSelected(ids: string[]) {
    if (ids.length === 1) {
      handleRemove(ids[0]);
      return;
    }
    const removed = localObjectsRef.current.filter((o) => ids.includes(o.id));
    bulkDeleteObjects.mutate(
      { expectedVersion: versionRef.current, objectIds: ids },
      {
        onSuccess: () => {
          if (removed.length > 0) {
            history.record({
              label: `Remove ${removed.length} stalls from map`,
              undo: [{ type: "add", items: removed.map(toHistoryItem) }],
              redo: [{ type: "remove", stallIds: removed.map((o) => o.stallId) }],
            });
          }
          selectIds([]);
          toast.success(`Removed ${ids.length} stalls from the plan`);
        },
        onError: (err) => toast.error(errorMessage(err, "Failed to remove stalls")),
      }
    );
  }

  function handleObjectKeyDown(e: React.KeyboardEvent, object: LiveObject) {
    if (!editable) return;
    const ids = selectedIdsRef.current;
    const inGroup = ids.length > 1 && ids.includes(object.id);
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      if (inGroup) handleRemoveSelected(ids);
      else handleRemove(object.id);
      return;
    }
    const delta = arrowDelta(e.key, e.shiftKey);
    if (!delta) return;
    e.preventDefault();
    const targetIds = inGroup ? ids : [object.id];
    for (const targetId of targetIds) {
      if (!nudgeBefore.current.has(targetId)) {
        const o = localObjectsRef.current.find((x) => x.id === targetId);
        if (o) nudgeBefore.current.set(targetId, o);
      }
      nudgeIds.current.add(targetId);
    }
    updateLocal((prev) => {
      const group = prev.filter((o) => targetIds.includes(o.id));
      const b = boundsOf(group);
      const dx = clampRange(delta.dx, -b.left, canvasWidth - b.right);
      const dy = clampRange(delta.dy, -b.top, canvasHeight - b.bottom);
      return prev.map((o) => (targetIds.includes(o.id) ? { ...o, x: round2(o.x + dx), y: round2(o.y + dy) } : o));
    });
    scheduleNudgeCommit();
  }

  // Mouse drag / resize — commits only on mouseup, constrained to canvas bounds
  // (the server independently re-validates bounds on write). Dragging a stall
  // that is part of a multi-selection moves the whole selection together.
  const dragState = useRef<{
    mode: "drag" | "resize";
    primaryId: string;
    startX: number;
    startY: number;
    starts: Map<string, LiveObject>;
    // A plain click (no movement) on a stall inside a multi-selection narrows to just that stall.
    collapseOnClick: boolean;
  } | null>(null);

  function handleObjectMouseDown(e: React.MouseEvent, object: LiveObject, mode: "drag" | "resize") {
    if (!editable || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (mode === "drag" && (e.shiftKey || e.ctrlKey || e.metaKey)) {
      const current = selectedIdsRef.current;
      selectIds(current.includes(object.id) ? current.filter((id) => id !== object.id) : [...current, object.id]);
      return;
    }
    let ids = selectedIdsRef.current;
    const collapseOnClick = mode === "drag" && ids.length > 1 && ids.includes(object.id);
    if (mode === "resize" || !ids.includes(object.id)) {
      ids = [object.id];
      selectIds(ids);
    }
    const starts = new Map(localObjectsRef.current.filter((o) => ids.includes(o.id)).map((o) => [o.id, o]));
    dragState.current = { mode, primaryId: object.id, startX: e.clientX, startY: e.clientY, starts, collapseOnClick };
    window.addEventListener("mousemove", handleWindowMouseMove);
    window.addEventListener("mouseup", handleWindowMouseUp);
  }

  function handleWindowMouseMove(e: MouseEvent) {
    const drag = dragState.current;
    if (!drag) return;
    const dx = (e.clientX - drag.startX) / scale;
    const dy = (e.clientY - drag.startY) / scale;
    const primary = drag.starts.get(drag.primaryId);
    if (!primary) return;
    if (drag.mode === "resize") {
      updateLocal((prev) =>
        prev.map((o) => {
          if (o.id !== primary.id) return o;
          const width = Math.max(20, Math.min(snapToGrid(primary.width + dx, snap, gridStep), canvasWidth - o.x));
          const height = Math.max(20, Math.min(snapToGrid(primary.height + dy, snap, gridStep), canvasHeight - o.y));
          return { ...o, width, height };
        })
      );
      return;
    }
    const b = boundsOf(Array.from(drag.starts.values()));
    let moveX = clampRange(snapToGrid(primary.x + dx, snap, gridStep) - primary.x, -b.left, canvasWidth - b.right);
    let moveY = clampRange(snapToGrid(primary.y + dy, snap, gridStep) - primary.y, -b.top, canvasHeight - b.bottom);
    let shownGuides: Guides | null = null;
    if (smartGuidesRef.current) {
      // Line the dragged group's edges and centre up with the stalls it is not carrying.
      const moving = { id: "dragging", x: b.left + moveX, y: b.top + moveY, width: b.right - b.left, height: b.bottom - b.top };
      const others = localObjectsRef.current.filter((o) => !drag.starts.has(o.id));
      const aligned = alignmentSnap(moving, others, 6 / scale);
      if (aligned.dx !== 0 || aligned.dy !== 0) {
        moveX = clampRange(moveX + aligned.dx, -b.left, canvasWidth - b.right);
        moveY = clampRange(moveY + aligned.dy, -b.top, canvasHeight - b.bottom);
      }
      if (aligned.guides.x.length > 0 || aligned.guides.y.length > 0) shownGuides = aligned.guides;
    }
    setGuides(shownGuides);
    updateLocal((prev) =>
      prev.map((o) => {
        const start = drag.starts.get(o.id);
        return start ? { ...o, x: round2(start.x + moveX), y: round2(start.y + moveY) } : o;
      })
    );
  }

  function handleWindowMouseUp() {
    const drag = dragState.current;
    dragState.current = null;
    window.removeEventListener("mousemove", handleWindowMouseMove);
    window.removeEventListener("mouseup", handleWindowMouseUp);
    setGuides(null);
    if (!drag) return;
    const changed = localObjectsRef.current.filter((o) => {
      const start = drag.starts.get(o.id);
      return !!start && (o.x !== start.x || o.y !== start.y || o.width !== start.width || o.height !== start.height);
    });
    if (changed.length === 0) {
      if (drag.collapseOnClick) selectIds([drag.primaryId]);
      return;
    }
    if (changed.length === 1) {
      const o = changed[0];
      commitObject(o.id, { x: o.x, y: o.y, width: o.width, height: o.height }, drag.starts.get(o.id));
      return;
    }
    void sendBulkUpdate(
      changed.map((o) => ({ objectId: o.id, x: o.x, y: o.y })),
      moveLabel(changed),
      drag.starts
    );
  }

  // Dragging on empty canvas draws a selection box; Shift/Ctrl/Cmd adds to the selection.
  const marqueeState = useRef<{
    startX: number;
    startY: number;
    clientX: number;
    clientY: number;
    additive: boolean;
    base: string[];
    baseElements: string[];
    moved: boolean;
  } | null>(null);

  function toCanvasPoint(clientX: number, clientY: number) {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: clampRange((clientX - rect.left) / scale, 0, canvasWidth),
      y: clampRange((clientY - rect.top) / scale, 0, canvasHeight),
    };
  }

  const drawState = useRef<{ startX: number; startY: number } | null>(null);

  function snapPoint(p: { x: number; y: number }) {
    return { x: snapToGrid(p.x, snap, gridStep), y: snapToGrid(p.y, snap, gridStep) };
  }

  function handleDrawMove(e: MouseEvent) {
    const d = drawState.current;
    if (!d) return;
    const p = snapPoint(toCanvasPoint(e.clientX, e.clientY));
    setDrawRect({ x1: d.startX, y1: d.startY, x2: p.x, y2: p.y });
  }

  function handleDrawUp(e: MouseEvent) {
    const d = drawState.current;
    drawState.current = null;
    window.removeEventListener("mousemove", handleDrawMove);
    window.removeEventListener("mouseup", handleDrawUp);
    setDrawRect(null);
    if (!d) return;
    const p = snapPoint(toCanvasPoint(e.clientX, e.clientY));
    const width = Math.abs(p.x - d.startX);
    const height = Math.abs(p.y - d.startY);
    if (width < MIN_DRAWN_STALL || height < MIN_DRAWN_STALL) {
      toast.info(`Drag a larger rectangle (at least ${MIN_DRAWN_STALL} px each way) to draw a stall.`);
      return;
    }
    setDrawnShape({ x: round2(Math.min(d.startX, p.x)), y: round2(Math.min(d.startY, p.y)), width: round2(width), height: round2(height) });
  }

  function handleCanvasMouseDown(e: React.MouseEvent) {
    if (!editable || e.button !== 0) return;
    e.preventDefault();
    if (drawMode && canManageStalls && !drawnShape) {
      const start = snapPoint(toCanvasPoint(e.clientX, e.clientY));
      drawState.current = { startX: start.x, startY: start.y };
      window.addEventListener("mousemove", handleDrawMove);
      window.addEventListener("mouseup", handleDrawUp);
      return;
    }
    const point = toCanvasPoint(e.clientX, e.clientY);
    marqueeState.current = {
      startX: point.x,
      startY: point.y,
      clientX: e.clientX,
      clientY: e.clientY,
      additive: e.shiftKey || e.ctrlKey || e.metaKey,
      base: selectedIdsRef.current,
      baseElements: elementsEditor.getSelectedIds(),
      moved: false,
    };
    window.addEventListener("mousemove", handleMarqueeMove);
    window.addEventListener("mouseup", handleMarqueeUp);
  }

  function handleMarqueeMove(e: MouseEvent) {
    const m = marqueeState.current;
    if (!m) return;
    if (!m.moved && Math.hypot(e.clientX - m.clientX, e.clientY - m.clientY) < MARQUEE_MIN_PX) return;
    m.moved = true;
    const point = toCanvasPoint(e.clientX, e.clientY);
    setMarquee({ x1: m.startX, y1: m.startY, x2: point.x, y2: point.y });
  }

  function handleMarqueeUp(e: MouseEvent) {
    const m = marqueeState.current;
    marqueeState.current = null;
    window.removeEventListener("mousemove", handleMarqueeMove);
    window.removeEventListener("mouseup", handleMarqueeUp);
    setMarquee(null);
    if (!m) return;
    if (!m.moved) {
      if (!m.additive) {
        selectIds([]);
        deselectElement();
      }
      return;
    }
    const point = toCanvasPoint(e.clientX, e.clientY);
    const rect = {
      left: Math.min(m.startX, point.x),
      top: Math.min(m.startY, point.y),
      right: Math.max(m.startX, point.x),
      bottom: Math.max(m.startY, point.y),
    };
    const hits = localObjectsRef.current.filter((o) => intersects(o, rect)).map((o) => o.id);
    if (hits.length > 0) {
      selectIds(m.additive ? Array.from(new Set([...m.base, ...hits])) : hits);
      return;
    }
    // Stalls and plan elements are never selected together: with no stall under the box, take the elements.
    const elementHits = elementsEditor.hitTest(rect);
    if (elementHits.length > 0) {
      elementsEditor.setSelection(m.additive ? Array.from(new Set([...m.baseElements, ...elementHits])) : elementHits);
      return;
    }
    if (!m.additive) {
      selectIds([]);
      deselectElement();
    }
  }

  useEffect(() => {
    return () => {
      // Never leave drag/selection listeners behind if the editor unmounts mid-drag.
      dragState.current = null;
      marqueeState.current = null;
      drawState.current = null;
    };
  }, []);

  // Escape clears the selection from anywhere on the page, except while typing
  // in a field or when a dialog/menu has already handled the key.
  useEffect(() => {
    if (generateOpen || importOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      if (selectedIdsRef.current.length > 0) {
        selectedIdsRef.current = [];
        setSelectedIds([]);
      }
      deselectElement();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [generateOpen, importOpen, deselectElement]);

  // Copy the selected stalls (their details and shape) so they can be pasted as new stalls here or in another hall.
  function handleCopy() {
    const chosen = localObjectsRef.current.filter((o) => selectedIdsRef.current.includes(o.id));
    const sources = chosen.map((o) => {
      const stall = stallById.get(o.stallId);
      return {
        code: stall?.code ?? null,
        stallType: stall?.stallType ?? null,
        size: stall?.size ?? null,
        price: stall?.price ?? 0,
        x: o.x,
        y: o.y,
        width: o.width,
        height: o.height,
        rotation: o.rotation,
      };
    });
    const next = buildClipboard(exhibitionId, sources);
    if (!next) {
      toast.info("Select one or more stalls to copy.");
      return;
    }
    saveClipboard(next);
    setClipboard(next);
    pasteCount.current = 0;
    toast.success(`Copied ${next.stalls.length} stall${next.stalls.length === 1 ? "" : "s"}. Paste with ${/Mac|iPhone|iPad/.test(navigator.platform) ? "Cmd" : "Ctrl"}+V, here or in another hall.`);
  }

  function handlePaste() {
    if (!editable || !canManageStalls || !clipboard || drawStalls.isPending) return;
    pasteCount.current += 1;
    const takenCodes = allStallCodes ?? stalls.map((s) => s.code).filter((code): code is string => !!code);
    const planned = planPaste(clipboard, takenCodes, clipboard.origin, { width: canvasWidth, height: canvasHeight }, pasteCount.current);
    if (!planned) {
      toast.error("These stalls are bigger than this plan. Make the canvas larger first.");
      return;
    }
    drawStalls.mutate(
      { expectedVersion: versionRef.current, stalls: planned },
      {
        onSuccess: (result) => {
          selectWhenPlaced.current = new Set(result.stallIds ?? []);
          toastWithUndo(`Pasted ${result.created} new stall${result.created === 1 ? "" : "s"}. Move them into place.`, result);
        },
        onError: (err) => toast.error(errorMessage(err, "Failed to paste the stalls")),
      }
    );
  }

  // Ctrl/Cmd+Z undoes, Ctrl/Cmd+Shift+Z or Ctrl+Y redoes. Fields keep their own text undo.
  const shortcutHandlers = useRef({ undo: handleUndo, redo: handleRedo });
  useEffect(() => {
    shortcutHandlers.current = { undo: handleUndo, redo: handleRedo };
  });
  useEffect(() => {
    if (!editable || generateOpen || importOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.defaultPrevented) return;
      const key = e.key.toLowerCase();
      const isUndo = key === "z" && !e.shiftKey;
      const isRedo = (key === "z" && e.shiftKey) || key === "y";
      if (!isUndo && !isRedo) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      e.preventDefault();
      void (isUndo ? shortcutHandlers.current.undo() : shortcutHandlers.current.redo());
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editable, generateOpen, importOpen]);

  // Ctrl/Cmd+C copies the selected stalls, Ctrl/Cmd+V pastes them as new stalls, ? lists the shortcuts.
  const clipboardShortcuts = useRef({ copy: handleCopy, paste: handlePaste });
  useEffect(() => {
    clipboardShortcuts.current = { copy: handleCopy, paste: handlePaste };
  });
  useEffect(() => {
    if (generateOpen || importOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      if (e.key === "?" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === "c" && selectedIdsRef.current.length > 0 && !window.getSelection()?.toString()) {
        e.preventDefault();
        clipboardShortcuts.current.copy();
      } else if (key === "v" && editable && canManageStalls) {
        e.preventDefault();
        clipboardShortcuts.current.paste();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editable, canManageStalls, generateOpen, importOpen]);

  // Publishing would take these off the map although exhibitors reserved or bought them there; the server refuses it.
  const bookedMissing = useMemo(
    () => (isDraft ? bookedStallsMissing(stalls, liveStallIds, mappedStallIds) : []),
    [isDraft, stalls, liveStallIds, mappedStallIds]
  );
  const canPublish = editable && objects.length > 0 && !publishPlan.isPending;

  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false);

  // The mutation (expected-version check) is unchanged; this only adds a review step first.
  function handlePublish() {
    setPublishConfirmOpen(false);
    publishPlan.mutate(versionRef.current, {
      onSuccess: () => toast.success("Floor plan published"),
      onError: (err) => toast.error(errorMessage(err, "Failed to publish floor plan")),
    });
  }

  const publishHint = !isDraft
    ? isPublished
      ? "Exhibitors and visitors see this version. Editing creates a draft copy."
      : null
    : objects.length === 0
      ? "Place at least one stall to publish"
      : bookedMissing.length > 0
        ? `Place ${bookedMissing.length === 1 ? "booked stall" : "booked stalls"} ${listCodes(bookedMissing)} again to publish`
      : unmappedStalls.length > 0
        ? `${unmappedStalls.length} ${unmappedStalls.length === 1 ? "stall isn't" : "stalls aren't"} on the map yet`
        : "Everything is placed. Ready to publish.";

  return (
    <div className="space-y-4">
      <AlertDialog open={publishConfirmOpen} onOpenChange={setPublishConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Publish this floor plan?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>
                  {objects.length} {objects.length === 1 ? "stall is" : "stalls are"} placed on the map.
                  {unmappedStalls.length > 0
                    ? ` ${unmappedStalls.length} ${unmappedStalls.length === 1 ? "stall isn't" : "stalls aren't"} placed and won't appear for visitors.`
                    : " Every stall is placed."}
                </p>
                {bookedMissing.length > 0 && (
                  <p className="rounded-lg border border-destructive/30 bg-destructive/10 p-2 text-destructive">
                    {bookedMissing.length === 1 ? "Stall" : "Stalls"} {listCodes(bookedMissing)} {bookedMissing.length === 1 ? "is" : "are"} reserved
                    or sold on the live plan but not on this draft. Place {bookedMissing.length === 1 ? "it" : "them"} again first, so
                    {bookedMissing.length === 1 ? " its exhibitor" : " their exhibitors"} still find {bookedMissing.length === 1 ? "it" : "them"} on the map.
                  </p>
                )}
                <p>
                  {hasLivePlan
                    ? "This replaces the plan exhibitors and visitors see now."
                    : "Exhibitors and visitors will see this plan straight away."}{" "}
                  The plan is locked once published; editing it later creates a new draft.
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction onClick={handlePublish} disabled={bookedMissing.length > 0}>
              Publish plan
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <div className="bg-card border border-border rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <h2 className="font-semibold">{plan.name}</h2>
            <Badge variant={plan.status === "published" ? "success" : plan.status === "archived" ? "outline" : "secondary"}>
              {plan.status === "draft" ? "Draft" : plan.status === "published" ? "Published" : "Archived"}
            </Badge>
          </div>
          {canEdit && (
            <div className="flex flex-col items-end gap-1">
              <div className="flex flex-wrap items-center justify-end gap-2">
              <BackgroundPanel
                plan={plan}
                editable={editable}
                settings={background}
                onUpload={editable && onReplaceBackground ? (file) => void onReplaceBackground(file) : undefined}
                uploading={replacingBackground}
              />
              <ScalePanel
                exhibitionId={exhibitionId}
                plan={plan}
                editable={editable}
                canManageStalls={canManageStalls}
                versionRef={versionRef}
                selectedStallWidth={selectedObjects.length === 1 ? (selected?.width ?? null) : null}
                stallCount={localObjects.length}
              />
              {isDraft ? (
                <Button onClick={() => setPublishConfirmOpen(true)} disabled={!canPublish}>
                  <Rocket className="w-4 h-4 mr-2" />
                  {publishPlan.isPending ? "Publishing..." : "Publish"}
                </Button>
              ) : isPublished ? (
                <Button onClick={handleEditPublished} disabled={cloneFloorPlan.isPending}>
                  <Pencil className="w-4 h-4 mr-2" />
                  {cloneFloorPlan.isPending ? "Creating draft..." : "Edit plan"}
                </Button>
              ) : null}
              </div>
              {publishHint && <p className="text-xs text-muted-foreground">{publishHint}</p>}
            </div>
          )}
        </div>

        <ol className="grid gap-3 sm:grid-cols-3">
          <Step
            number={1}
            title="Background"
            detail={resolvedBackground ? "Venue image added" : "Optional"}
            done={!!resolvedBackground}
          />
          <Step
            number={2}
            title="Place stalls"
            detail={
              stalls.length === 0
                ? stallsInOtherHalls > 0
                  ? "All stalls are in other halls"
                  : "No stalls created yet"
                : `${placedCount} of ${stalls.length} placed${stallsInOtherHalls > 0 ? ` (${stallsInOtherHalls} in other halls)` : ""}`
            }
            done={stalls.length > 0 && unmappedStalls.length === 0}
          >
            {stalls.length > 0 && <Progress className="h-1.5" value={(placedCount / stalls.length) * 100} aria-label="Stalls placed on the floor plan" />}
          </Step>
          <Step number={3} title="Publish" detail={isPublished ? "Live for visitors" : "Not published yet"} done={isPublished} />
        </ol>

        {isDraft && hasLivePlan && (
          <p className="text-sm bg-warning/10 text-warning-ink border border-warning/20 rounded-lg p-3">
            You're editing a draft. Exhibitors and visitors still see the previously published plan until you publish this one.
          </p>
        )}
      </div>

      <div className="flex flex-col lg:flex-row gap-4">
        {isMobile ? (
          <div className="flex-1 min-w-0 space-y-4">
            {editable && (
              // There is no Ctrl+Z on a phone, so undo and redo are always on screen.
              <div className="flex items-center gap-2 bg-card border border-border rounded-xl p-2">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  aria-label="Undo"
                  title={history.undoLabel ? `Undo: ${history.undoLabel}` : "Nothing to undo"}
                  disabled={!history.canUndo || history.busy}
                  onClick={() => void handleUndo()}
                >
                  <Undo2 className="w-4 h-4 mr-2" />
                  Undo
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  aria-label="Redo"
                  title={history.redoLabel ? `Redo: ${history.redoLabel}` : "Nothing to redo"}
                  disabled={!history.canRedo || history.busy}
                  onClick={() => void handleRedo()}
                >
                  <Redo2 className="w-4 h-4 mr-2" />
                  Redo
                </Button>
              </div>
            )}
            <MobileObjectList
              objects={localObjects}
              stallById={stallById}
              canEdit={editable}
              onCommit={commitObject}
              onRemove={handleRemove}
              canvasWidth={canvasWidth}
              canvasHeight={canvasHeight}
            />
            <MobileElementList
              elements={elementsEditor.localElements}
              selectedId={elementsEditor.selectedElement?.id ?? null}
              canEdit={editable}
              canvasWidth={canvasWidth}
              canvasHeight={canvasHeight}
              onSelect={elementsEditor.select}
              onDeselect={elementsEditor.deselect}
              onCommit={elementsEditor.applyPatch}
              onRemove={elementsEditor.remove}
              sessionRooms={sessionRooms}
            />
          </div>
        ) : (
          <div className="flex-1 min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2 bg-card border border-border rounded-xl p-2">
              {editable && (
                <>
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    aria-label="Undo"
                    title={history.undoLabel ? `Undo: ${history.undoLabel} (Ctrl+Z)` : "Nothing to undo"}
                    disabled={!history.canUndo || history.busy}
                    onClick={() => void handleUndo()}
                  >
                    <Undo2 className="w-4 h-4" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    aria-label="Redo"
                    title={history.redoLabel ? `Redo: ${history.redoLabel} (Ctrl+Shift+Z)` : "Nothing to redo"}
                    disabled={!history.canRedo || history.busy}
                    onClick={() => void handleRedo()}
                  >
                    <Redo2 className="w-4 h-4" />
                  </Button>
                  <div className="w-px h-6 bg-border mx-1" aria-hidden />
                </>
              )}
              <Button
                type="button"
                size="icon"
                variant="outline"
                aria-label="Zoom out"
                disabled={zoom <= MIN_ZOOM}
                onClick={() => setZoom((z) => Math.max(MIN_ZOOM, z / ZOOM_STEP))}
              >
                <ZoomOut className="w-4 h-4" />
              </Button>
              <span className="text-sm tabular-nums w-12 text-center" aria-live="polite">
                {Math.round(scale * 100)}%
              </span>
              <Button
                type="button"
                size="icon"
                variant="outline"
                aria-label="Zoom in"
                disabled={zoom >= MAX_ZOOM}
                onClick={() => setZoom((z) => Math.min(MAX_ZOOM, z * ZOOM_STEP))}
              >
                <ZoomIn className="w-4 h-4" />
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => setZoom(1)} disabled={zoom === 1}>
                <Maximize className="w-4 h-4 mr-1" />
                Fit
              </Button>
              {editable && (
                <Button
                  type="button"
                  size="sm"
                  variant={snap ? "secondary" : "outline"}
                  aria-pressed={snap}
                  onClick={() => setSnap((v) => !v)}
                >
                  <Grid3x3 className="w-4 h-4 mr-1" />
                  Snap to grid ({gridLabel})
                </Button>
              )}
              {editable && (
                <Button
                  type="button"
                  size="sm"
                  variant={smartGuides ? "secondary" : "outline"}
                  aria-pressed={smartGuides}
                  title="Show guides and snap when a stall lines up with its neighbours"
                  onClick={() => setSmartGuides((v) => !v)}
                >
                  <Magnet className="w-4 h-4 mr-1" />
                  Guides
                </Button>
              )}
              {selectedObjects.length > 0 && (
                <Button type="button" size="sm" variant="outline" onClick={handleCopy} title="Copy the selected stalls (Ctrl+C)">
                  <Copy className="w-4 h-4 mr-1" />
                  Copy
                </Button>
              )}
              {editable && canManageStalls && clipboard && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={drawStalls.isPending}
                  onClick={handlePaste}
                  title="Paste the copied stalls as new stalls (Ctrl+V)"
                >
                  <ClipboardPaste className="w-4 h-4 mr-1" />
                  Paste {clipboard.stalls.length}
                </Button>
              )}
              <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} canCopy />
              {editable && canManageStalls && (
                <Button
                  type="button"
                  size="sm"
                  variant={drawMode ? "secondary" : "outline"}
                  aria-pressed={drawMode}
                  onClick={() => setDrawMode((v) => !v)}
                >
                  <PencilRuler className="w-4 h-4 mr-1" />
                  Draw stall
                </Button>
              )}
              {editable && localObjects.length > 1 && (
                <Button type="button" size="sm" variant="outline" onClick={() => selectIds(localObjects.map((o) => o.id))}>
                  <BoxSelect className="w-4 h-4 mr-1" />
                  Select all
                </Button>
              )}
              {editable && elementsEditor.localElements.length > 1 && (
                <Button type="button" size="sm" variant="outline" onClick={() => elementsEditor.selectAll()}>
                  <BoxSelect className="w-4 h-4 mr-1" />
                  Select elements
                </Button>
              )}
            </div>
            {editable && drawMode && canManageStalls && (
              <p className="text-xs text-muted-foreground px-1">
                Draw stall is on: drag a rectangle on an empty part of the plan to create a stall there. Turn it off to move or select stalls again.
              </p>
            )}
            {editable && (localObjects.length > 1 || elementsEditor.localElements.length > 1) && (
              <p className="text-xs text-muted-foreground px-1">
                Tip: drag on an empty area to select several stalls (or, where there are none, several plan elements), or Shift-click to add one.
                Then move, align or space them together.
              </p>
            )}

            <div
              ref={containerRef}
              className="bg-muted/30 border border-border rounded-xl overflow-auto max-h-[75vh]"
            >
              <div className="p-4">
                <div style={{ width: canvasWidth * scale, height: canvasHeight * scale }}>
                  <div
                    ref={canvasRef}
                    className={cn("relative bg-card border border-border rounded-lg", drawMode && canManageStalls && "cursor-crosshair")}
                    style={{
                      width: canvasWidth,
                      height: canvasHeight,
                      transform: `scale(${scale})`,
                      transformOrigin: "top left",
                    }}
                    onMouseDown={handleCanvasMouseDown}
                    onClick={() => {
                      if (!editable) {
                        selectIds([]);
                        deselectElement();
                      }
                    }}
                  >
                    <FloorPlanBackground
                      url={background.visible ? resolvedBackground : null}
                      opacity={background.values.opacity}
                      brightness={background.values.brightness}
                      fit={background.values.fit}
                    />
                    {editable && snap && (
                      <div
                        aria-hidden
                        className="absolute inset-0 pointer-events-none"
                        style={{
                          backgroundImage:
                            "linear-gradient(to right, rgba(100,116,139,0.18) 1px, transparent 1px), linear-gradient(to bottom, rgba(100,116,139,0.18) 1px, transparent 1px)",
                          backgroundSize: `${gridStep}px ${gridStep}px`,
                        }}
                      />
                    )}
                    {guides && (
                      <div aria-hidden data-testid="alignment-guides" className="absolute inset-0 pointer-events-none" style={{ zIndex: 200000 }}>
                        {guides.x.map((x) => (
                          <div key={`gx-${x}`} className="absolute top-0 bottom-0 bg-primary" style={{ left: x, width: Math.max(1, 1 / scale) }} />
                        ))}
                        {guides.y.map((y) => (
                          <div key={`gy-${y}`} className="absolute left-0 right-0 bg-primary" style={{ top: y, height: Math.max(1, 1 / scale) }} />
                        ))}
                      </div>
                    )}
                    {elementsEditor.localElements.length > 0 && (
                      <div className="absolute inset-0 pointer-events-none" style={{ zIndex: ELEMENT_LAYER_Z_INDEX }}>
                        {elementsEditor.localElements.map((element) => {
                          const isSelected = elementsEditor.selectedIds.includes(element.id);
                          return (
                            <FloorPlanElementShape
                              key={element.id}
                              element={element}
                              tabIndex={0}
                              role="button"
                              aria-label={`Plan feature: ${elementName(element)}`}
                              aria-pressed={isSelected}
                              className={cn(
                                "pointer-events-auto",
                                editable && "cursor-move",
                                editable && element.type === "label" && "outline outline-1 outline-dashed outline-border",
                                isSelected && "ring-2 ring-primary ring-offset-2 ring-offset-background"
                              )}
                              onMouseDown={(e) => elementsEditor.handleMouseDown(e, element, "drag")}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (!editable) elementsEditor.select(element.id);
                              }}
                              onKeyDown={(e) => elementsEditor.handleKeyDown(e, element)}
                            >
                              {editable && isSelected && elementsEditor.selectedIds.length === 1 && (
                                <div
                                  className="absolute bottom-0 right-0 w-3 h-3 cursor-se-resize bg-primary/30 rounded-tl"
                                  onMouseDown={(e) => elementsEditor.handleMouseDown(e, element, "resize")}
                                />
                              )}
                            </FloorPlanElementShape>
                          );
                        })}
                      </div>
                    )}
                    {localObjects.map((object) => {
                      const stall = stallById.get(object.stallId);
                      const isSelected = selectedIds.includes(object.id);
                      return (
                        <div
                          key={object.id}
                          tabIndex={0}
                          role="button"
                          aria-label={`Stall ${stall?.code ?? object.stallId.slice(0, 6)}`}
                          aria-pressed={isSelected}
                          className={cn(
                            "absolute border-2 rounded-md flex flex-col items-center justify-center select-none",
                            stall ? STATUS_STYLES[stall.status] : "bg-card border-border",
                            editable && "cursor-move",
                            isSelected && "ring-2 ring-primary ring-offset-2 ring-offset-background"
                          )}
                          style={{
                            left: object.x,
                            top: object.y,
                            width: object.width,
                            height: object.height,
                            zIndex: object.zIndex,
                            transform: object.rotation ? `rotate(${object.rotation}deg)` : undefined,
                          }}
                          onMouseDown={(e) => handleObjectMouseDown(e, object, "drag")}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!editable) selectIds([object.id]);
                          }}
                          onKeyDown={(e) => handleObjectKeyDown(e, object)}
                        >
                          {object.labelVisible && (
                            <span className="text-xs font-mono font-semibold pointer-events-none">
                              {stall?.code ?? object.stallId.slice(0, 6)}
                            </span>
                          )}
                          {editable && selectedIds.length <= 1 && (
                            <div
                              className="absolute bottom-0 right-0 w-3 h-3 cursor-se-resize bg-primary/30 rounded-tl"
                              onMouseDown={(e) => handleObjectMouseDown(e, object, "resize")}
                            />
                          )}
                        </div>
                      );
                    })}
                    {drawRect && (
                      <div
                        aria-hidden
                        className="absolute pointer-events-none border-2 border-dashed border-primary bg-primary/10"
                        style={{
                          left: Math.min(drawRect.x1, drawRect.x2),
                          top: Math.min(drawRect.y1, drawRect.y2),
                          width: Math.abs(drawRect.x2 - drawRect.x1),
                          height: Math.abs(drawRect.y2 - drawRect.y1),
                          zIndex: 100000,
                        }}
                      />
                    )}
                    {drawnShape && (
                      <div
                        aria-hidden
                        className="absolute pointer-events-none border-2 border-dashed border-primary bg-primary/10"
                        style={{ left: drawnShape.x, top: drawnShape.y, width: drawnShape.width, height: drawnShape.height, zIndex: 100000 }}
                      />
                    )}
                    {marquee && (
                      <div
                        aria-hidden
                        className="absolute pointer-events-none border border-primary bg-primary/10"
                        style={{
                          left: Math.min(marquee.x1, marquee.x2),
                          top: Math.min(marquee.y1, marquee.y2),
                          width: Math.abs(marquee.x2 - marquee.x1),
                          height: Math.abs(marquee.y2 - marquee.y1),
                          zIndex: 100000,
                        }}
                      />
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="w-full lg:w-72 space-y-4">
          {editable && (
            <div className="bg-card border border-border rounded-xl p-4 space-y-3">
              <h3 className="font-semibold text-sm">Stalls to place</h3>
              {canManageStalls && (
                <>
                  <Button size="sm" variant="outline" className="w-full" onClick={() => setGenerateOpen(true)}>
                    <Boxes className="w-3.5 h-3.5 mr-1.5" />
                    Generate stalls
                  </Button>
                  {/* Here rather than in the canvas toolbar, so it is also reachable on phones, where the canvas is replaced by a list. */}
                  <Button size="sm" variant="outline" className="w-full" onClick={() => setImportOpen(true)}>
                    <FileUp className="w-3.5 h-3.5 mr-1.5" />
                    Import plan file
                  </Button>
                </>
              )}
              {unmappedStalls.length === 0 ? (
                stalls.length === 0 ? (
                  // Nothing can be placed (and no Stall Properties panel can open) until the
                  // exhibition has stalls; say so and link to where they are created.
                  <div className="space-y-2">
                    <p className="text-xs text-muted-foreground">
                      {stallsInOtherHalls > 0
                        ? "Every stall is already placed in another hall. "
                        : "This exhibition has no stalls yet. "}
                      {canManageStalls
                        ? "Generate a block above, or add them one by one."
                        : stallsInOtherHalls > 0
                          ? "Remove some from the other hall's plan to place them here."
                          : "Add stalls first, then place them on this plan."}
                    </p>
                    <Button asChild size="sm" variant="outline">
                      <Link to={`/organizer/stalls?exhibitionId=${exhibitionId}`}>
                        <Plus className="w-3.5 h-3.5 mr-1" />
                        Add stalls
                      </Link>
                    </Button>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5 text-primary" />
                    All stalls are placed on this plan.
                  </p>
                )
              ) : (
                <>
                  {unmappedStalls.length > 1 && (
                    <div className="space-y-1.5">
                      <Button size="sm" className="w-full" onClick={handlePlaceAll} disabled={bulkAddObjects.isPending || addObject.isPending}>
                        <LayoutGrid className="w-3.5 h-3.5 mr-1.5" />
                        {bulkAddObjects.isPending ? "Placing..." : `Place all (${unmappedStalls.length})`}
                      </Button>
                      <p className="text-xs text-muted-foreground">
                        Puts them in a grid below your existing stalls. Then drag each one into position.
                      </p>
                    </div>
                  )}
                  <ul className="space-y-2 max-h-48 overflow-auto">
                    {unmappedStalls.map((stall) => (
                      <li key={stall.id} className="flex items-center justify-between gap-2 text-sm">
                        <span className="font-mono">{stall.code ?? stall.id.slice(0, 6)}</span>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleAddStall(stall)}
                          disabled={addObject.isPending || bulkAddObjects.isPending}
                        >
                          <Plus className="w-3.5 h-3.5 mr-1" />
                          Place
                        </Button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}

          {editable && <ElementPalette onAdd={elementsEditor.add} disabled={elementsEditor.adding} />}

          {elementsEditor.selectedElement && !isMobile && (
            <ElementPanel
              key={elementsEditor.selectedElement.id}
              element={elementsEditor.selectedElement}
              canEdit={editable}
              canvasWidth={canvasWidth}
              canvasHeight={canvasHeight}
              siblingZIndexes={elementsEditor.localElements.filter((o) => o.id !== elementsEditor.selectedElement?.id).map((o) => o.zIndex)}
              onCommit={(patch) => elementsEditor.applyPatch(elementsEditor.selectedElement!.id, patch)}
              onRemove={() => elementsEditor.remove(elementsEditor.selectedElement!.id)}
              sessionRooms={sessionRooms}
            />
          )}

          {elementsEditor.selectedElements.length > 1 && !isMobile && (
            <MultiSelectPanel
              count={elementsEditor.selectedElements.length}
              noun="plan elements"
              singular="plan element"
              removeText={`Remove ${elementsEditor.selectedElements.length} from plan`}
              canEdit={editable}
              onAlign={elementsEditor.align}
              onDistribute={elementsEditor.distribute}
              onRemove={() => elementsEditor.removeSelected()}
              onClear={deselectElement}
              removing={elementsEditor.removing}
            />
          )}

          {selected && !isMobile && (
            <PropertiesPanel
              key={selected.id}
              object={selected}
              stall={stallById.get(selected.stallId)}
              canEdit={editable}
              scale={readScale(plan.scaleMetresPerUnit)}
              canvasWidth={canvasWidth}
              canvasHeight={canvasHeight}
              siblingZIndexes={localObjects.filter((o) => o.id !== selected.id).map((o) => o.zIndex)}
              onCommit={(patch) => {
                const before = selected;
                updateLocal((prev) => prev.map((o) => (o.id === selected.id ? { ...o, ...patch } : o)));
                commitObject(selected.id, patch, before);
              }}
              onRemove={() => handleRemove(selected.id)}
            />
          )}

          {selectedObjects.length > 1 && !isMobile && (
            <MultiSelectPanel
              count={selectedObjects.length}
              noun="stalls"
              singular="stall"
              removeText={`Remove ${selectedObjects.length} from map`}
              canEdit={editable}
              onAlign={handleAlign}
              onDistribute={handleDistribute}
              onRemove={() => handleRemoveSelected(selectedObjects.map((o) => o.id))}
              onClear={() => selectIds([])}
              removing={bulkDeleteObjects.isPending}
            />
          )}

          <div className="bg-card border border-border rounded-xl p-4 space-y-2">
            <p className="text-sm font-medium">Legend</p>
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-sm">
                <div className={`w-4 h-4 rounded border ${STALL_LEGEND_SWATCH.available}`} />
                <span className="text-muted-foreground">Available</span>
              </div>
              <div className="flex items-center gap-2 text-sm">
                <div className={`w-4 h-4 rounded border ${STALL_LEGEND_SWATCH.reserved}`} />
                <span className="text-muted-foreground">Reserved</span>
              </div>
              <div className="flex items-center gap-2 text-sm">
                <div className={`w-4 h-4 rounded border ${STALL_LEGEND_SWATCH.sold}`} />
                <span className="text-muted-foreground">Sold</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {drawnShape && (
        <DrawStallDialog
          open
          onOpenChange={(open) => {
            if (!open && !drawStalls.isPending) setDrawnShape(null);
          }}
          existingCodes={existingCodes}
          defaults={lastDrawn}
          pending={drawStalls.isPending}
          onSubmit={handleDrawSubmit}
        />
      )}

      {importOpen && (
        <ImportVectorDialog
          open
          onOpenChange={(open) => {
            if (!open && !drawStalls.isPending && !importingBackground) setImportOpen(false);
          }}
          existingStalls={existingStalls}
          existingBoxes={localObjects}
          elementBoxes={elementsEditor.localElements}
          canvasWidth={canvasWidth}
          canvasHeight={canvasHeight}
          pending={drawStalls.isPending || importingBackground}
          canSetBackground={!!onReplaceBackground}
          hasBackground={!!plan.backgroundUrl}
          needsScale={readScale(plan.scaleMetresPerUnit) === null}
          onSubmit={(created, options) => void handleImportSubmit(created, options)}
        />
      )}

      {generateOpen && (
        <GenerateStallsDialog
          open
          onOpenChange={(open) => {
            if (!open && !generateStalls.isPending) setGenerateOpen(false);
          }}
          existing={localObjects}
          elements={elementsEditor.localElements}
          existingCodes={existingCodes}
          canvasWidth={canvasWidth}
          canvasHeight={canvasHeight}
          pending={generateStalls.isPending}
          onSubmit={handleGenerate}
        />
      )}
    </div>
  );
}

function MultiSelectPanel({
  count,
  noun,
  singular,
  removeText,
  canEdit,
  onAlign,
  onDistribute,
  onRemove,
  onClear,
  removing,
}: {
  count: number;
  /** What is selected, plural and singular ("stalls" / "stall", "plan elements" / "plan element"). */
  noun: string;
  singular: string;
  removeText: string;
  canEdit: boolean;
  onAlign: (mode: AlignMode) => void;
  onDistribute: (axis: DistributeAxis) => void;
  onRemove: () => void;
  onClear: () => void;
  removing: boolean;
}) {
  const alignButtons: Array<{ mode: AlignMode; label: string; icon: typeof AlignStartVertical }> = [
    { mode: "left", label: "Align left", icon: AlignStartVertical },
    { mode: "hcenter", label: "Align centers horizontally", icon: AlignCenterVertical },
    { mode: "right", label: "Align right", icon: AlignEndVertical },
    { mode: "top", label: "Align top", icon: AlignStartHorizontal },
    { mode: "vcenter", label: "Align centers vertically", icon: AlignCenterHorizontal },
    { mode: "bottom", label: "Align bottom", icon: AlignEndHorizontal },
  ];
  return (
    <div className="bg-card border border-border rounded-xl p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold text-sm">{count} {noun} selected</h3>
        <Button type="button" size="sm" variant="ghost" onClick={onClear}>
          Clear
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">Drag any selected {singular} to move them all. Arrow keys nudge the group.</p>
      <div className="space-y-1.5">
        <p className="text-xs font-medium">Align</p>
        <div className="grid grid-cols-6 gap-1">
          {alignButtons.map(({ mode, label, icon: Icon }) => (
            <Button key={mode} type="button" size="icon" variant="outline" aria-label={label} title={label} disabled={!canEdit} onClick={() => onAlign(mode)}>
              <Icon className="w-4 h-4" />
            </Button>
          ))}
        </div>
      </div>
      <div className="space-y-1.5">
        <p className="text-xs font-medium">Space evenly</p>
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" size="sm" variant="outline" disabled={!canEdit || count < 3} onClick={() => onDistribute("horizontal")}>
            <AlignHorizontalSpaceBetween className="w-4 h-4 mr-1" />
            Across
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={!canEdit || count < 3} onClick={() => onDistribute("vertical")}>
            <AlignVerticalSpaceBetween className="w-4 h-4 mr-1" />
            Down
          </Button>
        </div>
        {count < 3 && <p className="text-xs text-muted-foreground">Select at least 3 {noun} to space them evenly.</p>}
      </div>
      {canEdit && (
        <Button variant="destructive" size="sm" className="w-full" onClick={onRemove} disabled={removing}>
          <Trash2 className="w-3.5 h-3.5 mr-2" />
          {removing ? "Removing..." : removeText}
        </Button>
      )}
    </div>
  );
}

function Step({
  number,
  title,
  detail,
  done,
  children,
}: {
  number: number;
  title: string;
  detail: string;
  done: boolean;
  children?: React.ReactNode;
}) {
  return (
    <li className="flex items-start gap-3">
      <span
        className={cn(
          "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold",
          done ? "bg-primary text-primary-foreground border-primary" : "border-border text-muted-foreground"
        )}
        aria-hidden
      >
        {done ? <Check className="w-3.5 h-3.5" /> : number}
      </span>
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="text-sm font-medium leading-tight">{title}</p>
        <p className="text-xs text-muted-foreground">{detail}</p>
        {children}
      </div>
    </li>
  );
}

function PropertiesPanel({
  object,
  stall,
  canEdit,
  scale,
  canvasWidth,
  canvasHeight,
  siblingZIndexes,
  onCommit,
  onRemove,
}: {
  object: LiveObject;
  stall: Stall | undefined;
  canEdit: boolean;
  /** Metres per canvas unit when the plan is calibrated. */
  scale: number | null;
  canvasWidth: number;
  canvasHeight: number;
  siblingZIndexes: number[];
  onCommit: (patch: Partial<LiveObject>) => void;
  onRemove: () => void;
}) {
  const [form, setForm] = useState({
    x: object.x,
    y: object.y,
    width: object.width,
    height: object.height,
    rotation: object.rotation,
  });

  // Parent remounts this panel (`key={selected.id}`) whenever the selected
  // object changes, so this effect only needs to reseed local form state
  // when that identity changes — not on every object.x/y/etc. update caused
  // by our own in-flight commits, which would otherwise clobber the field
  // the user is actively editing.
  useEffect(() => {
    setForm({ x: object.x, y: object.y, width: object.width, height: object.height, rotation: object.rotation });
  }, [object.id, object.x, object.y, object.width, object.height, object.rotation]);

  function commit() {
    const x = Math.min(Math.max(0, form.x), Math.max(0, canvasWidth - form.width));
    const y = Math.min(Math.max(0, form.y), Math.max(0, canvasHeight - form.height));
    const width = Math.min(Math.max(1, form.width), canvasWidth);
    const height = Math.min(Math.max(1, form.height), canvasHeight);
    onCommit({ x, y, width, height, rotation: form.rotation });
  }

  return (
    <div className="bg-card border border-border rounded-xl p-4 space-y-3">
      <h3 className="font-semibold text-sm">
        Stall {stall?.code ?? object.stallId.slice(0, 6)}
      </h3>
      {scale && (
        <p className="text-xs text-muted-foreground" data-testid="stall-real-size">
          About {sizeLabelFromScale(form.width, form.height, scale)} · {formatArea(stallAreaSqm(form.width, form.height, scale))}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label className="text-xs">X</Label>
          <Input
            type="number"
            disabled={!canEdit}
            value={form.x}
            onChange={(e) => setForm((f) => ({ ...f, x: Number(e.target.value) }))}
            onBlur={commit}
            onKeyDown={(e) => e.key === "Enter" && commit()}
          />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Y</Label>
          <Input
            type="number"
            disabled={!canEdit}
            value={form.y}
            onChange={(e) => setForm((f) => ({ ...f, y: Number(e.target.value) }))}
            onBlur={commit}
            onKeyDown={(e) => e.key === "Enter" && commit()}
          />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Width</Label>
          <Input
            type="number"
            disabled={!canEdit}
            value={form.width}
            onChange={(e) => setForm((f) => ({ ...f, width: Number(e.target.value) }))}
            onBlur={commit}
            onKeyDown={(e) => e.key === "Enter" && commit()}
          />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Height</Label>
          <Input
            type="number"
            disabled={!canEdit}
            value={form.height}
            onChange={(e) => setForm((f) => ({ ...f, height: Number(e.target.value) }))}
            onBlur={commit}
            onKeyDown={(e) => e.key === "Enter" && commit()}
          />
        </div>
        <div className="space-y-1 col-span-2">
          <Label className="text-xs">Rotation</Label>
          <Input
            type="number"
            disabled={!canEdit}
            value={form.rotation}
            onChange={(e) => setForm((f) => ({ ...f, rotation: Number(e.target.value) }))}
            onBlur={commit}
            onKeyDown={(e) => e.key === "Enter" && commit()}
          />
        </div>
      </div>

      <div className="space-y-1">
        <Label className="text-xs">Stacking order</Label>
        <div className="flex gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="flex-1"
            disabled={!canEdit}
            onClick={() => onCommit({ zIndex: Math.max(0, ...siblingZIndexes, object.zIndex) + 1 })}
          >
            <ChevronsUp className="w-3.5 h-3.5 mr-1" />
            Bring to front
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="flex-1"
            disabled={!canEdit}
            onClick={() => onCommit({ zIndex: Math.min(0, ...siblingZIndexes, object.zIndex) - 1 })}
          >
            <ChevronsDown className="w-3.5 h-3.5 mr-1" />
            Send to back
          </Button>
        </div>
      </div>

      <div className="flex items-center justify-between">
        <Label htmlFor={`label-visible-${object.id}`} className="text-xs">
          Show stall label on map
        </Label>
        <Switch
          id={`label-visible-${object.id}`}
          disabled={!canEdit}
          checked={object.labelVisible}
          onCheckedChange={(checked) => onCommit({ labelVisible: checked })}
        />
      </div>

      {canEdit && (
        <Button variant="destructive" size="sm" className="w-full" onClick={onRemove}>
          <Trash2 className="w-3.5 h-3.5 mr-2" />
          Remove from map
        </Button>
      )}
    </div>
  );
}

function MobileObjectList({
  objects,
  stallById,
  canEdit,
  onCommit,
  onRemove,
  canvasWidth,
  canvasHeight,
}: {
  objects: LiveObject[];
  stallById: Map<string, Stall>;
  canEdit: boolean;
  onCommit: (id: string, patch: Partial<LiveObject>) => void;
  onRemove: (id: string) => void;
  canvasWidth: number;
  canvasHeight: number;
}) {
  if (objects.length === 0) {
    return (
      <div className="flex-1 bg-card border border-border rounded-xl p-6">
        <p className="text-sm text-muted-foreground text-center">No stalls mapped on this plan yet.</p>
      </div>
    );
  }

  // Nothing can be changed on this plan, so its numbers are left out and only the stalls are named.
  if (!canEdit) {
    return (
      <ul aria-label="Stalls on this plan" className="flex flex-1 flex-wrap content-start gap-2">
        {objects.map((object) => {
          const stall = stallById.get(object.stallId);
          return (
            <li key={object.id} className={cn("rounded-md border px-2.5 py-1 font-mono text-sm", stall ? STATUS_STYLES[stall.status] : "border-border")}>
              {stall?.code ?? object.stallId.slice(0, 6)}
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <div className="flex-1 space-y-3">
      {objects.map((object) => (
        <MobileObjectRow
          key={object.id}
          object={object}
          stall={stallById.get(object.stallId)}
          canEdit={canEdit}
          canvasWidth={canvasWidth}
          canvasHeight={canvasHeight}
          siblingZIndexes={objects.filter((o) => o.id !== object.id).map((o) => o.zIndex)}
          onCommit={(patch) => onCommit(object.id, patch)}
          onRemove={() => onRemove(object.id)}
        />
      ))}
    </div>
  );
}

function MobileObjectRow({
  object,
  stall,
  canEdit,
  canvasWidth,
  canvasHeight,
  siblingZIndexes,
  onCommit,
  onRemove,
}: {
  object: LiveObject;
  stall: Stall | undefined;
  canEdit: boolean;
  canvasWidth: number;
  canvasHeight: number;
  siblingZIndexes: number[];
  onCommit: (patch: Partial<LiveObject>) => void;
  onRemove: () => void;
}) {
  const [form, setForm] = useState({ x: object.x, y: object.y, width: object.width, height: object.height });

  useEffect(() => {
    setForm({ x: object.x, y: object.y, width: object.width, height: object.height });
  }, [object.x, object.y, object.width, object.height]);

  function commit() {
    const width = Math.min(Math.max(1, form.width), canvasWidth);
    const height = Math.min(Math.max(1, form.height), canvasHeight);
    const x = Math.min(Math.max(0, form.x), Math.max(0, canvasWidth - width));
    const y = Math.min(Math.max(0, form.y), Math.max(0, canvasHeight - height));
    onCommit({ x, y, width, height });
  }

  return (
    <div className={cn("border rounded-lg p-3 space-y-2", stall ? STATUS_STYLES[stall.status] : "border-border")}>
      <div className="flex items-center justify-between">
        <span className="font-mono font-semibold text-sm">{stall?.code ?? object.stallId.slice(0, 6)}</span>
        {canEdit && (
          <Button variant="ghost" size="sm" onClick={onRemove}>
            <Trash2 className="w-3.5 h-3.5" />
          </Button>
        )}
      </div>
      <div className="grid grid-cols-4 gap-2">
        {(["x", "y", "width", "height"] as const).map((field) => (
          <div key={field} className="space-y-1">
            <Label className="text-xs capitalize">{field}</Label>
            <Input
              type="number"
              disabled={!canEdit}
              value={form[field]}
              onChange={(e) => setForm((f) => ({ ...f, [field]: Number(e.target.value) }))}
              onBlur={commit}
              onKeyDown={(e) => e.key === "Enter" && commit()}
            />
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="flex-1"
          disabled={!canEdit}
          onClick={() => onCommit({ zIndex: Math.max(0, ...siblingZIndexes, object.zIndex) + 1 })}
        >
          <ChevronsUp className="w-3.5 h-3.5 mr-1" />
          Front
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="flex-1"
          disabled={!canEdit}
          onClick={() => onCommit({ zIndex: Math.min(0, ...siblingZIndexes, object.zIndex) - 1 })}
        >
          <ChevronsDown className="w-3.5 h-3.5 mr-1" />
          Back
        </Button>
      </div>
      <div className="flex items-center justify-between">
        <Label htmlFor={`mobile-label-visible-${object.id}`} className="text-xs">
          Show stall label on map
        </Label>
        <Switch
          id={`mobile-label-visible-${object.id}`}
          disabled={!canEdit}
          checked={object.labelVisible}
          onCheckedChange={(checked) => onCommit({ labelVisible: checked })}
        />
      </div>
    </div>
  );
}
