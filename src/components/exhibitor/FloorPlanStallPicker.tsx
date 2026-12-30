import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { siteOrigin } from "@/lib/nativeApp";
import { STALL_LEGEND_SWATCH, STALL_STATUS_CLASSES } from "@/components/floorplan/stallStatusPalette";
import { Box, LocateFixed, Share2, Store } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger, TooltipProvider } from "@/components/ui/tooltip";
import { cn, resolveAssetUrl } from "@/lib/utils";
import { formatDateRange } from "@/lib/dateRange";
import { StallPostcardDialog } from "@/components/exhibitor/StallPostcardDialog";
import type { PublicFloorPlan, PublicStallSummary } from "@/hooks/usePublicExhibitions";
import { ZoomableFloorPlanCanvas, type PlanFocus } from "@/components/floorplan/ZoomableFloorPlanCanvas";
import { HallView3D, canUseWebGL } from "@/components/floorplan/hallView3dSupport";
import { StallLocationInsights } from "@/components/floorplan/StallLocationInsights";
import {
  DEFAULT_VIEW,
  formatPrice,
  priceRange,
  stallSummary,
  stallVisual,
  distinctZones,
  showEverything,
  stallMatchesFilters,
  toggleCompare,
  areaLabelFor,
  MAX_COMPARE,
  type MapView,
} from "@/components/floorplan/floorPlanView";
import { FloorPlanViewControls } from "@/components/floorplan/FloorPlanViewControls";
import { FloorPlanElementsLayer } from "@/components/floorplan/FloorPlanElementShape";
import { StallFacilities } from "@/components/floorplan/StallFacilities";
import { StallCompare } from "@/components/floorplan/StallCompare";
import { StallDetailsCard } from "@/components/floorplan/StallDetailsCard";
import { BESIDE_MAP_ON_SHORT_SCREENS, bringMapUp, keepMapClear, showMap, tooSmallToTap } from "@/components/floorplan/mapClear";
import { answerOnce, type FocusRequest } from "@/components/floorplan/focusRequest";
import { hallNameOf } from "@/components/floorplan/hallPlaces";
import { apiUrl } from "@/lib/apiClient";
import { getStallPath } from "@/lib/publicUrls";
import { usePlanViewMode } from "@/components/floorplan/planViewMode";

interface FloorPlanStallPickerProps {
  floorPlan: PublicFloorPlan;
  onSelectStall: (stallId: string) => void;
  selecting: boolean;
  /** What the button that takes a stall says, and the line under it. */
  reserveLabels?: { action: string; busy: string; note: string };
  /** Given while they hold a stall that is not paid for: carries on with it. */
  onContinue?: () => void;
  /**
   * Optional — the backend's conditional update on reservation is the real
   * concurrency guard, this is purely cosmetic in case a caller already
   * knows (from other context) that a stall shouldn't be offered.
   */
  disabledStallIds?: string[];
  /**
   * Browse-only: stalls can be inspected but not reserved (application not approved yet,
   * a stall is already held, or the business is blocked). `readOnlyNote` explains why.
   */
  readOnly?: boolean;
  readOnlyNote?: string;
  /** The exhibitor's own stalls on this plan; they are outlined and listed in the legend. */
  mineStallIds?: string[];
  /** The exhibitor's own branding, for "See it with my brand in 3D". */
  brand?: { name: string | null; logoUrl: string | null; primaryColor: string | null; secondaryColor: string | null } | null;
  /** The event, for "Share my stall": the postcard says where and when to find the exhibitor. `publicId` is null while it has no public page. */
  event?: { publicId: string | null; name: string; startDate: string | null; endDate: string | null } | null;
  /** Opens this stall and brings it into view whenever `token` changes, e.g. "Show on map" from the list of own stalls. */
  focusStall?: FocusRequest | null;
  /** Inside a dialog, which has less height than a page. */
  inDialog?: boolean;
  /** When given, stalls reserved by someone else can be queued for. */
  waitlist?: {
    entries: Array<{ stallId: string; status: "waiting" | "offered"; position: number }>;
    pending: boolean;
    onJoin: (stallId: string) => void;
    onLeave: (stallId: string) => void;
  };
}

const NONE: string[] = [];
const RESERVE_LABELS = { action: "Reserve this stall", busy: "Reserving...", note: "We hold it for 1 hour while you review and pay." };

const stallName = (stall: PublicStallSummary) => `Stall ${stall.code ?? stall.id.slice(0, 6)}`;

const STATUS_STYLES = {
  ...STALL_STATUS_CLASSES,
  // Every stall opens its details here; the fainter ones cannot be reserved.
  reserved: "bg-warning/20 border-warning opacity-80 hover:opacity-100",
  sold: "bg-destructive/20 border-destructive/50 opacity-80 hover:opacity-100",
} as const;

function toNumber(value: string | number): number {
  return typeof value === "number" ? value : Number(value);
}

function stallAriaLabel(stall: PublicStallSummary): string {
  const parts = [
    `Stall ${stall.code ?? stall.id.slice(0, 6)}`,
    stall.stallType,
    stall.status,
    stall.status === "available" ? formatPrice(stall.price) : null,
  ].filter((part): part is string => Boolean(part));
  return parts.join(", ");
}

/**
 * Visual map for RESERVING a stall (approved exhibitor's "Select Stall"
 * flow), adapted from PublishedFloorPlan.tsx's public "apply to exhibit"
 * rendering — same absolute-positioned scaled canvas and status colors, but
 * a different action (reserve, not apply) and no application-flow copy.
 *
 * Staleness handling: this component does not re-check availability itself
 * before calling `onSelectStall` — the backend's conditional update on the
 * reservation endpoint is the authoritative guard against a race, and
 * duplicating that check here would just be a second, non-authoritative
 * copy of it. Instead, the parent is expected to (a) refetch the floor-plan
 * query when this picker is opened, so it starts from fresh data, and
 * (b) refetch again if the reservation call comes back 409 (stall taken by
 * someone else since); when the floor plan prop is refreshed after a 409,
 * the open details follow it and say the stall is taken.
 */
export default function FloorPlanStallPicker({
  floorPlan,
  onSelectStall,
  selecting,
  reserveLabels = RESERVE_LABELS,
  onContinue,
  disabledStallIds,
  readOnly = false,
  readOnlyNote,
  mineStallIds,
  waitlist,
  brand,
  event = null,
  focusStall = null,
  inDialog = false,
}: FloorPlanStallPickerProps) {
  const [selectedStall, setSelectedStall] = useState<PublicStallSummary | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<HTMLDivElement | null>(null);
  const detailsRef = useRef<HTMLElement | null>(null);
  const [view, setView] = useState<MapView>(DEFAULT_VIEW);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [focus, setFocus] = useState<PlanFocus | null>(null);
  const viewMode = usePlanViewMode();
  // "See it with my brand": which stall wears the exhibitor's brand in 3D; a new token replays the walk-in view.
  const [preview, setPreview] = useState<{ stallId: string; token: number } | null>(null);
  const canPreview = !!brand && (!!brand.logoUrl || !!brand.name) && canUseWebGL();
  // "Share my stall": the walk-in view of the exhibitor's own stall, drawn into a postcard.
  const [postcardOpen, setPostcardOpen] = useState(false);
  const [capture, setCapture] = useState<((ctx: CanvasRenderingContext2D, width: number, height: number) => void) | null>(null);
  const takeCapture = useCallback((next: ((ctx: CanvasRenderingContext2D, width: number, height: number) => void) | null) => setCapture(() => next), []);
  // By what they hold: the callers build these anew on every render, and new ones would draw the whole 3D hall again.
  const mineKey = (mineStallIds ?? NONE).join(" ");
  const mineSet = useMemo(() => new Set(mineKey ? mineKey.split(" ") : NONE), [mineKey]);
  const disabledKey = (disabledStallIds ?? NONE).join(" ");
  const disabledSet = useMemo(() => new Set(disabledKey ? disabledKey.split(" ") : NONE), [disabledKey]);
  const queuedKey = (waitlist?.entries ?? []).map((e) => e.stallId).join(" ");
  const queuedSet = useMemo(() => new Set(queuedKey ? queuedKey.split(" ") : NONE), [queuedKey]);
  // One of their stalls at a time: the one being shared or looked at, else the first.
  const myStalls = floorPlan.objects.filter((o) => mineSet.has(o.stallId)).map((o) => o.stall);
  const myStall = myStalls.find((s) => s.id === preview?.stallId) ?? myStalls.find((s) => s.id === selectedStall?.id) ?? myStalls[0] ?? null;
  const canPostcard = canPreview && !!myStall && !!event;
  // Visitors see who is on a stall once it is paid for, so only then is there anything for a stall link to open.
  const linkEventId = myStall?.status === "sold" ? event?.publicId ?? null : null;
  // The postcard needs the 3D view behind it; closing it goes back to the map as it was.
  const flatBefore = useRef(false);
  const shareRef = useRef<HTMLButtonElement | null>(null);
  const sharePostcard = () => {
    if (!myStall) return;
    setSelectedStall(null);
    flatBefore.current = viewMode.mode === "2d";
    viewMode.show("3d");
    setPreview({ stallId: myStall.id, token: Date.now() });
    setPostcardOpen(true);
  };
  const closePostcard = () => {
    setPostcardOpen(false);
    setPreview(null);
    if (flatBefore.current) viewMode.show("2d");
  };
  // The 3D view could not be loaded, so the map went back to 2D (and said so): there is nothing to draw a picture of.
  useEffect(() => {
    if (postcardOpen && viewMode.mode === "2d") {
      setPostcardOpen(false);
      setPreview(null);
    }
  }, [postcardOpen, viewMode.mode]);

  const canvasWidth = toNumber(floorPlan.canvasWidth);
  const canvasHeight = toNumber(floorPlan.canvasHeight);

  // When the plan refreshes (e.g. after a 409 conflict) the open details follow it, so a stall that was just taken says
  // so instead of offering a reservation that will fail.
  const [justTaken, setJustTaken] = useState<string | null>(null);
  const openStall = useRef(selectedStall);
  openStall.current = selectedStall;
  useEffect(() => {
    const before = openStall.current;
    if (!before) return;
    const now = floorPlan.objects.find((o) => o.stallId === before.id)?.stall ?? null;
    if (before.status === "available" && now && now.status !== "available") setJustTaken(now.id);
    setSelectedStall(now);
  }, [floorPlan]);

  // The brand preview belongs to the open details it was asked from, or to the postcard, which closes them.
  const ownStallId = myStall?.id;
  useEffect(() => {
    if (!postcardOpen) setPreview((current) => (current && current.stallId !== selectedStall?.id ? null : current));
  }, [selectedStall?.id, postcardOpen]);

  // The details open over the bottom of the screen; the map moves up when they would cover it.
  const selectedId = selectedStall?.id;
  useEffect(() => {
    if (selectedId) keepMapClear(mapRef.current, detailsRef.current);
  }, [selectedId]);
  // Opened with the keyboard: the details come after every other stall on the map, so the focus goes to them.
  const toCard = useRef(false);
  const focusToken = focus?.token;
  useEffect(() => {
    if (focusToken) showMap(mapRef.current, detailsRef.current);
  }, [focusToken]);
  useEffect(() => {
    if (toCard.current) detailsRef.current?.focus({ preventScroll: true });
    toCard.current = false;
  }, [selectedId, focusToken]);
  const closeDetails = (byKeyboard: boolean) => {
    // The button that was pressed goes away with the details, so a keyboard user is put back on the stall (or the 2D / 3D switch).
    const find = (selector: string) => rootRef.current?.querySelector<HTMLElement>(selector);
    const back = byKeyboard && selectedStall ? find(`[data-stall-id="${CSS.escape(selectedStall.id)}"]`) ?? find('[data-place-jump]') ?? find('[aria-label="Show the plan as"] [aria-pressed="true"]') : null;
    setSelectedStall(null);
    back?.focus({ preventScroll: true });
  };

  const stalls = floorPlan.objects.map((o) => o.stall);
  const availableCount = stalls.filter((s) => s.status === "available" && !disabledSet.has(s.id)).length;
  const reservedCount = stalls.filter((s) => s.status === "reserved").length;
  const soldCount = stalls.filter((s) => s.status === "sold").length;
  const range = priceRange(stalls);
  const zones = distinctZones(stalls);
  const shownCount = stalls.filter((s) => stallMatchesFilters(s, view, disabledSet)).length;
  const compared = compareIds.map((id) => stalls.find((s) => s.id === id)).filter((s): s is PublicStallSummary => !!s);
  const overview = floorPlan.objects.map((o) => ({
    x: toNumber(o.x),
    y: toNumber(o.y),
    width: toNumber(o.width),
    height: toNumber(o.height),
    emphasis: o.stall.status === "available" && stallMatchesFilters(o.stall, view, disabledSet),
  }));

  // Opens a stall and brings it into view: asked for by its code, as the exhibitor's own, or from another page. Filters
  // that would hide it are cleared.
  const jumpTo = (stall: PublicStallSummary) => {
    const object = floorPlan.objects.find((o) => o.stallId === stall.id);
    if (!object) return;
    if (!stallMatchesFilters(stall, view, disabledSet)) setView(showEverything);
    if (!disabledSet.has(stall.id)) setSelectedStall(stall);
    setFocus({ x: toNumber(object.x) + toNumber(object.width) / 2, y: toNumber(object.y) + toNumber(object.height) / 2, size: Math.min(toNumber(object.width), toNumber(object.height)), token: Date.now() });
  };

  // Chosen by its name instead of pressed in the picture: the camera goes there too. The same function every time, or the
  // whole 3D hall is drawn again.
  const jumpRef = useRef(jumpTo);
  jumpRef.current = jumpTo;
  const openIn3d = useCallback((stall: PublicStallSummary, byName?: boolean) => {
    if (!byName) return setSelectedStall(stall);
    toCard.current = true;
    jumpRef.current(stall);
  }, []);

  // A stall that the new filters hide can no longer stay selected.
  useEffect(() => {
    setSelectedStall((current) => (current && !stallMatchesFilters(current, view, disabledSet) ? null : current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  // "Show on map".
  useEffect(() => {
    const stall = focusStall && floorPlan.objects.find((o) => o.stallId === focusStall.stallId)?.stall;
    if (!focusStall || !stall || !answerOnce(focusStall)) return;
    toCard.current = !!focusStall.byKeyboard;
    jumpTo(stall);
    // Only a new request is a new focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusStall?.token]);

  // Same rule as the 2D tiles: every stall opens its details.
  const canOpen = useCallback((stall: PublicStallSummary) => !disabledSet.has(stall.id), [disabledSet]);
  const emphasisOf = useCallback(
    (stall: PublicStallSummary) => (mineSet.has(stall.id) ? "mine" : stall.heldForYou ? "held" : queuedSet.has(stall.id) ? "queued" : null),
    [mineSet, queuedSet]
  );
  // In 3D the exhibitor's own stall always wears their brand; "See it with my brand" puts it on the stall they look at.
  const { name: brandName = null, logoUrl = null, primaryColor = null, secondaryColor = null } = brand ?? {};
  const dressedId = preview?.stallId ?? ownStallId;
  const previewToken = preview?.token ?? 0;
  const dressed = useMemo(
    () => (canPreview && dressedId ? { name: brandName, logoUrl, primaryColor, secondaryColor, stallId: dressedId, token: previewToken } : null),
    [canPreview, dressedId, previewToken, brandName, logoUrl, primaryColor, secondaryColor]
  );

  const selectedIsMine = !!selectedStall && mineSet.has(selectedStall.id);
  const queueEntry = selectedStall && waitlist?.entries.find((e) => e.stallId === selectedStall.id);
  const note = (text: string) => (
    <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground" role="note">
      {text}
    </p>
  );

  return (
    <TooltipProvider>
      {/* min-w-0: the picker lives in a grid dialog, whose automatic column minimum would otherwise follow the canvas width */}
      <div ref={rootRef} className="min-w-0 space-y-4">
        <div className="flex flex-wrap gap-x-4 gap-y-2 sm:justify-end">
          <div className="flex items-center gap-2">
            <div className={`w-4 h-4 rounded border ${STALL_LEGEND_SWATCH.available}`} />
            <span className="text-sm text-muted-foreground">Available ({availableCount})</span>
          </div>
          <div className="flex items-center gap-2">
            <div className={`w-4 h-4 rounded border ${STALL_LEGEND_SWATCH.available} ring-2 ring-primary ring-offset-1 ring-offset-background`} />
            <span className="text-sm text-muted-foreground">Selected</span>
          </div>
          {stalls.some((s) => s.heldForYou) && (
            <div className="flex items-center gap-2">
              <div className={`w-4 h-4 rounded border-2 border-success ${STALL_LEGEND_SWATCH.available}`} />
              <span className="text-sm text-muted-foreground">Held for you</span>
            </div>
          )}
          {waitlist && waitlist.entries.length > 0 && (
            <div className="flex items-center gap-2">
              <div className={`w-4 h-4 rounded border ${STALL_LEGEND_SWATCH.reserved} ring-2 ring-warning`} />
              <span className="text-sm text-muted-foreground">On your waitlist</span>
            </div>
          )}
          {mineSet.size > 0 && (
            <div className="flex items-center gap-2">
              <div className={`w-4 h-4 rounded border-2 border-primary ${STALL_LEGEND_SWATCH.sold}`} />
              <span className="text-sm text-muted-foreground">Your stall</span>
            </div>
          )}
          <div className="flex items-center gap-2">
            <div className={`w-4 h-4 rounded border ${STALL_LEGEND_SWATCH.reserved}`} />
            <span className="text-sm text-muted-foreground">Reserved ({reservedCount})</span>
          </div>
          <div className="flex items-center gap-2">
            <div className={`w-4 h-4 rounded border ${STALL_LEGEND_SWATCH.sold}`} />
            <span className="text-sm text-muted-foreground">Sold ({soldCount})</span>
          </div>
        </div>

        <FloorPlanViewControls stalls={stalls} view={view} onChange={setView} shownCount={shownCount} onJump={jumpTo} />

        {myStall && (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="outline" className="h-11 shrink-0 md:h-8" onClick={() => jumpTo(myStalls[(myStalls.findIndex((s) => s.id === selectedStall?.id) + 1) % myStalls.length])}>
              <LocateFixed className="w-3.5 h-3.5 mr-1" />
              {myStalls.length === 1 ? "Show my stall" : selectedStall && mineSet.has(selectedStall.id) ? "Show my next stall" : "Show my stalls"}
            </Button>
            {canPostcard && (
              <>
                <Button ref={shareRef} type="button" size="sm" variant="outline" className="h-11 shrink-0 md:h-8" onClick={sharePostcard}>
                  <Share2 className="w-3.5 h-3.5 mr-1" />
                  Share my stall
                </Button>
                <p className="text-sm text-muted-foreground">Share a picture of your stall in the hall, with where to find you.</p>
              </>
            )}
          </div>
        )}

        {/* On wide screens the details have their own place beside the map, so choosing a stall moves and hides nothing. */}
        <div className="space-y-4 xl:grid xl:grid-cols-[minmax(0,1fr)_22rem] xl:items-start xl:gap-4 xl:space-y-0">
        <div className="min-w-0 space-y-4">
        <div ref={mapRef} className={cn("scroll-mt-4", selectedStall && BESIDE_MAP_ON_SHORT_SCREENS)}>
        <ZoomableFloorPlanCanvas canvasWidth={canvasWidth} canvasHeight={canvasHeight} backgroundUrl={floorPlan.backgroundUrl}
          background={{ opacity: floorPlan.backgroundOpacity, brightness: floorPlan.backgroundBrightness, fit: floorPlan.backgroundFit }}
          overview={overview}
          focus={focus}
          frame="beside-card"
          viewMode={viewMode.mode}
          onViewModeChange={viewMode.choose}
          countViewsOf={floorPlan.id}
          view3d={({ resetToken, focus: focus3d, walk, onLost }) => (
            <HallView3D
              floorPlan={floorPlan}
              view={view}
              disabledStallIds={disabledSet}
              selectedStallId={selectedStall?.id ?? null}
              canSelect={canOpen}
              emphasis={emphasisOf}
              onSelectStall={openIn3d}
              resetToken={resetToken}
              focus={focus3d}
              walk={walk}
              onLost={onLost}
              preview={dressed}
              onCapture={canPostcard ? takeCapture : undefined}
            />
          )}
        >
          <FloorPlanElementsLayer elements={floorPlan.elements ?? []} />
          {floorPlan.objects.map((object) => {
            const stall = object.stall;
            const visible = stallMatchesFilters(stall, view, disabledSet);
            const opens = visible && canOpen(stall);
            const queued = queuedSet.has(stall.id);
            const isMine = mineSet.has(stall.id);
            const pv = stallVisual(stall, view, range, zones);
            return (
              <Tooltip key={object.id}>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    data-stall-id={stall.id}
                    className={cn(
                      "absolute border-2 rounded-md flex items-center justify-center transition-colors",
                      pv ? pv.className : STATUS_STYLES[stall.status],
                      isMine && "border-primary ring-2 ring-primary opacity-100",
                      stall.heldForYou && "border-success ring-2 ring-success",
                      queued && "ring-2 ring-warning ring-offset-1 ring-offset-background",
                      !visible && "opacity-20 pointer-events-none",
                      !opens && visible && "cursor-not-allowed opacity-60",
                      selectedStall?.id === stall.id && "ring-2 ring-primary ring-offset-2 ring-offset-background"
                    )}
                    style={{
                      left: toNumber(object.x),
                      top: toNumber(object.y),
                      width: toNumber(object.width),
                      height: toNumber(object.height),
                      zIndex: object.zIndex,
                      transform: toNumber(object.rotation) ? `rotate(${toNumber(object.rotation)}deg)` : undefined,
                      ...pv?.style,
                    }}
                    onClick={(e) => {
                      toCard.current = e.detail === 0;
                      if (tooSmallToTap(e.currentTarget)) jumpTo(stall);
                      else setSelectedStall(stall);
                    }}
                    disabled={!opens}
                    aria-label={isMine ? `${stallAriaLabel(stall)}, your stall` : stall.heldForYou ? `${stallAriaLabel(stall)}, held for you` : stallAriaLabel(stall)}
                    aria-pressed={selectedStall?.id === stall.id}
                  >
                    {object.labelVisible && (
                      <span className="text-xs font-medium text-foreground truncate px-1">
                        {stall.code ?? stall.stallType}
                      </span>
                    )}
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  <div className="text-sm">
                    <p className="font-medium">Stall {stall.code ?? stall.id.slice(0, 6)}</p>
                    <p className="text-muted-foreground capitalize">
                      {stall.stallType} • {stall.status}
                    </p>
                    {isMine && <p className="text-primary font-medium">Your stall</p>}
                    {stall.heldForYou && <p className="text-success-ink font-medium">Held for you</p>}
                    {stall.status === "available" && <p className="text-primary font-medium">{formatPrice(stall.price)}</p>}
                  </div>
                </TooltipContent>
              </Tooltip>
            );
          })}
        </ZoomableFloorPlanCanvas>
        </div>

        <StallCompare
          stalls={compared}
          areaOf={(stall) => areaLabelFor(floorPlan, stall.id)}
          onRemove={(id) => setCompareIds((ids) => ids.filter((x) => x !== id))}
          onClear={() => setCompareIds([])}
          renderAction={(stall) =>
            !readOnly && stall.status === "available" ? (
              <Button type="button" size="sm" className="w-full" disabled={selecting} onClick={() => onSelectStall(stall.id)}>
                {onContinue ? "Switch to" : "Reserve"} {stall.code ?? ""}
              </Button>
            ) : null
          }
        />

        </div>

        {selectedStall ? (
          <StallDetailsCard
            ref={detailsRef}
            beside
            inDialog={inDialog}
            title={stallName(selectedStall)}
            price={selectedStall.status === "sold" && !selectedIsMine ? null : formatPrice(selectedStall.price)}
            onClose={closeDetails}
            summary={
              <>
                <p className="text-sm text-muted-foreground">{stallSummary(selectedStall, areaLabelFor(floorPlan, selectedStall.id))}</p>
                {selectedIsMine ? (
                  <p className="text-sm font-medium text-primary">Your stall</p>
                ) : selectedStall.status === "sold" ? (
                  <p className="text-sm font-medium text-foreground">{selectedStall.exhibitor?.name ?? "Sold"}</p>
                ) : selectedStall.status === "reserved" ? (
                  <p role="status" className="text-sm font-medium text-warning-ink">{justTaken === selectedStall.id ? "Another exhibitor just reserved this stall." : "Reserved by another exhibitor."}</p>
                ) : selectedStall.heldForYou ? (
                  <p className="text-sm font-medium text-success-ink">The organizer is holding this stall for you.</p>
                ) : null}
              </>
            }
            details={
              <>
                <StallFacilities stall={selectedStall} />
                <StallLocationInsights floorPlan={floorPlan} stallId={selectedStall.id} />
              </>
            }
            primary={
              selectedIsMine ? (
                readOnlyNote ? note(readOnlyNote) : onContinue ? (
                  <div>
                    <Button className="h-11 w-full" onClick={onContinue}>Review and pay</Button>
                    <p className="mt-1 text-center text-xs text-muted-foreground">Or choose another stall to switch to it.</p>
                  </div>
                ) : null
              ) : selectedStall.status === "sold" ? null : readOnly ? (
                note(readOnlyNote ?? "You can't reserve a stall right now.")
              ) : selectedStall.status === "available" ? (
                <div>
                  <Button className="h-11 w-full gap-2" onClick={() => onSelectStall(selectedStall.id)} disabled={selecting}>
                    <Store className="w-4 h-4" />
                    {selecting ? reserveLabels.busy : reserveLabels.action}
                  </Button>
                  <p className="mt-1 text-center text-xs text-muted-foreground">{reserveLabels.note}</p>
                </div>
              ) : !waitlist ? null : queueEntry ? (
                <div className="space-y-2">
                  <p className="rounded-md bg-warning/10 px-3 py-2 text-sm" role="status">
                    You are {queueEntry.position === 1 ? "next in line" : `number ${queueEntry.position} in line`} for this stall. If it frees up we hold it for you for 24 hours and let you know.
                  </p>
                  <Button type="button" variant="outline" className="w-full" disabled={waitlist.pending} onClick={() => waitlist.onLeave(selectedStall.id)}>
                    {waitlist.pending ? "Leaving..." : "Leave the waitlist"}
                  </Button>
                </div>
              ) : (
                <div>
                  <Button type="button" className="h-11 w-full" disabled={waitlist.pending} onClick={() => waitlist.onJoin(selectedStall.id)}>
                    {waitlist.pending ? "Joining..." : "Join the waitlist"}
                  </Button>
                  <p className="mt-1 text-center text-xs text-muted-foreground">If it frees up we hold it for you for 24 hours and let you know.</p>
                </div>
              )
            }
            secondary={
              <>
                {canPreview && (selectedIsMine || selectedStall.status !== "sold") && (
                  <Button
                    type="button"
                    variant="outline"
                    className="min-w-0 flex-1 gap-2 px-2"
                    onClick={() => {
                      viewMode.show("3d");
                      setPreview({ stallId: selectedStall.id, token: Date.now() });
                      bringMapUp(mapRef.current, detailsRef.current);
                    }}
                  >
                    <Box className="hidden h-4 w-4 shrink-0 sm:block sideways:hidden" aria-hidden="true" />
                    <span className="xl:hidden">See in 3D</span>
                    <span className="hidden xl:inline">{preview?.stallId === selectedStall.id ? "Walk in again" : "See it with my brand in 3D"}</span>
                  </Button>
                )}
                {selectedStall.status !== "sold" && !selectedIsMine && (
                  <Button
                    type="button"
                    variant="outline"
                    className="min-w-0 flex-1 px-2"
                    aria-pressed={compareIds.includes(selectedStall.id)}
                    disabled={!compareIds.includes(selectedStall.id) && compareIds.length >= MAX_COMPARE}
                    onClick={() => setCompareIds((ids) => toggleCompare(ids, selectedStall.id))}
                  >
                    <span className="xl:hidden">{compareIds.includes(selectedStall.id) ? "Comparing" : "Compare"}</span>
                    <span className="hidden xl:inline">
                      {compareIds.includes(selectedStall.id)
                        ? "Remove from comparison"
                        : compareIds.length >= MAX_COMPARE
                          ? `Comparing ${MAX_COMPARE} already`
                          : "Compare this stall"}
                    </span>
                  </Button>
                )}
              </>
            }
          />
        ) : (
          <div className={cn("hidden rounded-lg border border-dashed border-border p-6 text-center xl:sticky xl:block", inDialog ? "xl:top-0" : "xl:top-4")}>
            <Store className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
            <p className="mt-3 font-medium text-foreground">Choose a stall on the map</p>
            <p className="mt-1 text-sm text-muted-foreground">Its size, price and location in the hall appear here.</p>
          </div>
        )}
        </div>
      </div>
      {canPostcard && myStall && brand && event && (
        <StallPostcardDialog
          open={postcardOpen}
          onOpenChange={(open) => !open && closePostcard()}
          returnFocusRef={shareRef}
          capture={capture}
          text={{
            name: brand.name?.trim() || "Visit our stall",
            where: `Find us at Stall ${myStall.code ?? myStall.id.slice(0, 6)}, ${hallNameOf(floorPlan)}`,
            when: `${event.name} · ${formatDateRange(event.startDate, event.endDate)}`,
          }}
          link={linkEventId ? `${siteOrigin()}${getStallPath(linkEventId, myStall.id)}` : null}
          qrUrl={linkEventId ? apiUrl(`/api/public/events/${encodeURIComponent(linkEventId)}/qr.png?stall=${encodeURIComponent(myStall.id)}&source=postcard`) : null}
          logoUrl={brand.logoUrl ? resolveAssetUrl(brand.logoUrl) : null}
          accent={brand.primaryColor && /^#[0-9a-f]{6}$/i.test(brand.primaryColor) ? brand.primaryColor : null}
          fileName={`${(brand.name ?? "stall").replace(/[^\w-]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "stall"}-${(myStall.code ?? "stall").toLowerCase()}.png`}
        />
      )}
    </TooltipProvider>
  );
}
