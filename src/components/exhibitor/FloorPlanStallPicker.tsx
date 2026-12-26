import { useCallback, useEffect, useRef, useState } from "react";
import { STALL_LEGEND_SWATCH, STALL_STATUS_CLASSES } from "@/components/floorplan/stallStatusPalette";
import { Box, Share2, Store } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger, TooltipProvider } from "@/components/ui/tooltip";
import { cn, resolveAssetUrl } from "@/lib/utils";
import { formatDateRange } from "@/lib/dateRange";
import { StallPostcardDialog } from "@/components/exhibitor/StallPostcardDialog";
import type { PublicFloorPlan, PublicStallSummary } from "@/hooks/usePublicExhibitions";
import { ZoomableFloorPlanCanvas } from "@/components/floorplan/ZoomableFloorPlanCanvas";
import { HallView3D, canUseWebGL } from "@/components/floorplan/hallView3dSupport";
import { StallLocationInsights } from "@/components/floorplan/StallLocationInsights";
import {
  DEFAULT_VIEW,
  formatPrice,
  priceRange,
  stallVisual,
  distinctZones,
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
import { getStallPath } from "@/lib/publicUrls";
import { usePlanViewMode } from "@/components/floorplan/planViewMode";

interface FloorPlanStallPickerProps {
  floorPlan: PublicFloorPlan;
  onSelectStall: (stallId: string) => void;
  selecting: boolean;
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
  /** When given, stalls reserved by someone else can be queued for. */
  waitlist?: {
    entries: Array<{ stallId: string; status: "waiting" | "offered"; position: number }>;
    pending: boolean;
    onJoin: (stallId: string) => void;
    onLeave: (stallId: string) => void;
  };
}

const STATUS_STYLES = {
  ...STALL_STATUS_CLASSES,
  // Reserved stalls cannot be picked here.
  reserved: "bg-warning/20 border-warning cursor-not-allowed opacity-60",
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
 * the effect below drops the selected-stall panel if that stall is no
 * longer available.
 */
export default function FloorPlanStallPicker({
  floorPlan,
  onSelectStall,
  selecting,
  disabledStallIds,
  readOnly = false,
  readOnlyNote,
  mineStallIds,
  waitlist,
  brand,
  event = null,
}: FloorPlanStallPickerProps) {
  const [selectedStall, setSelectedStall] = useState<PublicStallSummary | null>(null);
  const detailsRef = useRef<HTMLDivElement | null>(null);
  const [view, setView] = useState<MapView>(DEFAULT_VIEW);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [focus, setFocus] = useState<{ x: number; y: number; token: number } | null>(null);
  const viewMode = usePlanViewMode();
  // "See it with my brand": which stall wears the exhibitor's brand in 3D; a new token replays the walk-in view.
  const [preview, setPreview] = useState<{ stallId: string; token: number } | null>(null);
  const canPreview = !!brand && (!!brand.logoUrl || !!brand.name) && canUseWebGL();
  // "Share my stall": the walk-in view of the exhibitor's own stall, drawn into a postcard.
  const [postcardOpen, setPostcardOpen] = useState(false);
  const [capture, setCapture] = useState<((ctx: CanvasRenderingContext2D, width: number, height: number) => void) | null>(null);
  const takeCapture = useCallback((next: ((ctx: CanvasRenderingContext2D, width: number, height: number) => void) | null) => setCapture(() => next), []);
  const myStall = floorPlan.objects.find((o) => (mineStallIds ?? []).includes(o.stallId))?.stall ?? null;
  const canPostcard = canPreview && !!myStall && !!event;
  // Visitors see who is on a stall once it is paid for, so only then is there anything for a stall link to open.
  const linkEventId = myStall?.status === "sold" ? event?.publicId ?? null : null;
  const sharePostcard = () => {
    if (!myStall) return;
    setSelectedStall(null);
    viewMode.show("3d");
    setPreview({ stallId: myStall.id, token: Date.now() });
    setPostcardOpen(true);
  };

  const canvasWidth = toNumber(floorPlan.canvasWidth);
  const canvasHeight = toNumber(floorPlan.canvasHeight);

  // If the floor plan data refreshes (e.g. after a 409 conflict) and the
  // currently-selected stall is no longer available, drop the confirm
  // panel instead of leaving it offering a reservation that will fail.
  useEffect(() => {
    setSelectedStall((current) => {
      if (!current) return current;
      const updated = floorPlan.objects.find((o) => o.stallId === current.id)?.stall;
      // A reserved stall stays selected when the exhibitor can queue for it.
      if (!updated || (updated.status !== "available" && !(waitlist && updated.status === "reserved"))) return null;
      return updated;
    });
  }, [floorPlan]);

  // The brand preview belongs to the stall it was asked for (or to the exhibitor's own stall, for the postcard).
  const ownStallId = myStall?.id;
  useEffect(() => {
    setPreview((current) => (current && current.stallId !== selectedStall?.id && current.stallId !== ownStallId ? null : current));
  }, [selectedStall?.id, ownStallId]);

  // On a phone the confirm panel sits below a tall map; bring it into view when a stall is tapped.
  useEffect(() => {
    if (selectedStall) detailsRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [selectedStall]);

  const disabledSet = new Set(disabledStallIds ?? []);
  const mineSet = new Set(mineStallIds ?? []);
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

  // Enter in the search box with an exact stall code: open that stall and bring it into view.
  const jumpTo = (stall: PublicStallSummary) => {
    const object = floorPlan.objects.find((o) => o.stallId === stall.id);
    if (!object) return;
    if (stall.status === "available" && !disabledSet.has(stall.id)) setSelectedStall(stall);
    setFocus({ x: toNumber(object.x) + toNumber(object.width) / 2, y: toNumber(object.y) + toNumber(object.height) / 2, token: Date.now() });
  };

  // A stall that the new filters hide can no longer stay selected.
  useEffect(() => {
    setSelectedStall((current) => (current && !stallMatchesFilters(current, view, disabledSet) ? null : current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  return (
    <TooltipProvider>
      {/* min-w-0: the picker lives in a grid dialog, whose automatic column minimum would otherwise follow the canvas width */}
      <div className="min-w-0 space-y-4">
        <div className="flex flex-wrap justify-end gap-4">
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

        {canPostcard && (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="outline" className="h-11 shrink-0 md:h-8" onClick={sharePostcard}>
              <Share2 className="w-3.5 h-3.5 mr-1" />
              Share my stall
            </Button>
            <p className="text-sm text-muted-foreground">A picture of your stall in the hall, with where to find you, ready to post.</p>
          </div>
        )}

        <ZoomableFloorPlanCanvas canvasWidth={canvasWidth} canvasHeight={canvasHeight} backgroundUrl={floorPlan.backgroundUrl}
          background={{ opacity: floorPlan.backgroundOpacity, brightness: floorPlan.backgroundBrightness, fit: floorPlan.backgroundFit }}
          overview={overview}
          focus={focus}
          viewMode={viewMode.mode}
          onViewModeChange={viewMode.choose}
          view3d={({ resetToken, focus: focus3d, walk }) => (
            <HallView3D
              floorPlan={floorPlan}
              view={view}
              disabledStallIds={disabledSet}
              selectedStallId={selectedStall?.id ?? null}
              // Same rule as the 2D tiles: available stalls can be picked, reserved ones opened to join the waitlist.
              canSelect={(stall) =>
                (stall.status === "available" && !disabledSet.has(stall.id)) || (!!waitlist && stall.status === "reserved" && !mineSet.has(stall.id))
              }
              emphasis={(stall) =>
                mineSet.has(stall.id) ? "mine" : stall.heldForYou ? "held" : waitlist?.entries.some((e) => e.stallId === stall.id) ? "queued" : null
              }
              onSelectStall={setSelectedStall}
              resetToken={resetToken}
              focus={focus3d}
              walk={walk}
              preview={preview && brand ? { ...brand, ...preview } : null}
              onCapture={canPostcard ? takeCapture : undefined}
            />
          )}
        >
          <FloorPlanElementsLayer elements={floorPlan.elements ?? []} />
          {floorPlan.objects.map((object) => {
            const stall = object.stall;
            const visible = stallMatchesFilters(stall, view, disabledSet);
            const isSelectable = stall.status === "available" && !disabledSet.has(stall.id) && visible;
            const queued = waitlist?.entries.find((e) => e.stallId === stall.id);
            // Reserved stalls open their details (to join a waitlist) but can never be reserved from here.
            const canQueue = !!waitlist && stall.status === "reserved" && !mineSet.has(stall.id) && visible;
            const isMine = mineSet.has(stall.id);
            const pv = stallVisual(stall, view, range, zones);
            return (
              <Tooltip key={object.id}>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    className={cn(
                      "absolute border-2 rounded-md flex items-center justify-center transition-colors",
                      pv ? pv.className : STATUS_STYLES[stall.status],
                      isMine && "border-primary ring-2 ring-primary opacity-100 cursor-default",
                      stall.heldForYou && "border-success ring-2 ring-success",
                      queued && "ring-2 ring-warning ring-offset-1 ring-offset-background",
                      !visible && "opacity-20 pointer-events-none",
                      !isSelectable && visible && stall.status === "available" && "cursor-not-allowed opacity-60",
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
                    onClick={() => (isSelectable || canQueue) && setSelectedStall(stall)}
                    disabled={!isSelectable && !canQueue}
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

        <StallCompare
          stalls={compared}
          areaOf={(stall) => areaLabelFor(floorPlan, stall.id)}
          onRemove={(id) => setCompareIds((ids) => ids.filter((x) => x !== id))}
          onClear={() => setCompareIds([])}
          renderAction={(stall) =>
            !readOnly && stall.status === "available" ? (
              <Button type="button" size="sm" className="w-full" disabled={selecting} onClick={() => onSelectStall(stall.id)}>
                Reserve {stall.code ?? ""}
              </Button>
            ) : null
          }
        />

        {selectedStall && (
          <div ref={detailsRef} className="sticky bottom-0 z-10 scroll-mb-28 bg-card rounded-lg border border-border p-4 shadow-lg animate-in fade-in slide-in-from-bottom-2">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h4 className="font-semibold text-foreground">Stall {selectedStall.code ?? selectedStall.id.slice(0, 6)}</h4>
                <p className="text-sm text-muted-foreground capitalize">
                  {selectedStall.stallType} stall{selectedStall.size ? ` · ${selectedStall.size}` : ""}
                </p>
                {areaLabelFor(floorPlan, selectedStall.id) && (
                  <p className="text-xs text-muted-foreground">About {areaLabelFor(floorPlan, selectedStall.id)}</p>
                )}
                <StallFacilities stall={selectedStall} />
                <StallLocationInsights floorPlan={floorPlan} stallId={selectedStall.id} />
                {selectedStall.heldForYou && <p className="text-xs font-medium text-success-ink">The organizer is holding this stall for you.</p>}
                {selectedStall.status === "reserved" && <p className="text-xs font-medium text-warning-ink">Reserved by another exhibitor.</p>}
              </div>
              <div className="text-right">
                <p className="text-2xl font-bold text-primary">{formatPrice(selectedStall.price)}</p>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              className="mt-3 w-full"
              aria-pressed={compareIds.includes(selectedStall.id)}
              disabled={!compareIds.includes(selectedStall.id) && compareIds.length >= MAX_COMPARE}
              onClick={() => setCompareIds((ids) => toggleCompare(ids, selectedStall.id))}
            >
              {compareIds.includes(selectedStall.id)
                ? "Remove from comparison"
                : compareIds.length >= MAX_COMPARE
                  ? `Comparing ${MAX_COMPARE} already`
                  : "Compare this stall"}
            </Button>
            {canPreview && (
              <Button
                type="button"
                variant="outline"
                className="mt-3 w-full gap-2"
                onClick={() => {
                  viewMode.show("3d");
                  setPreview({ stallId: selectedStall.id, token: Date.now() });
                  detailsRef.current?.parentElement?.scrollIntoView?.({ block: "start", behavior: "smooth" });
                }}
              >
                <Box className="w-4 h-4" />
                {preview?.stallId === selectedStall.id ? "Walk in again" : "See it with my brand in 3D"}
              </Button>
            )}
            {selectedStall.status === "reserved" ? (
              waitlist && !readOnly ? (
                (() => {
                  const entry = waitlist.entries.find((e) => e.stallId === selectedStall.id);
                  return entry ? (
                    <div className="mt-3 space-y-2">
                      <p className="rounded-md bg-warning/10 px-3 py-2 text-sm" role="status">
                        You are {entry.position === 1 ? "next in line" : `number ${entry.position} in line`} for this stall. If it frees up we hold it for you for 24 hours and let you know.
                      </p>
                      <Button type="button" variant="outline" className="w-full" disabled={waitlist.pending} onClick={() => waitlist.onLeave(selectedStall.id)}>
                        {waitlist.pending ? "Leaving..." : "Leave the waitlist"}
                      </Button>
                    </div>
                  ) : (
                    <div className="mt-3 space-y-2">
                      <Button type="button" className="h-12 w-full" disabled={waitlist.pending} onClick={() => waitlist.onJoin(selectedStall.id)}>
                        {waitlist.pending ? "Joining..." : "Join the waitlist"}
                      </Button>
                      <p className="text-center text-xs text-muted-foreground">If it frees up we hold it for you for 24 hours and let you know.</p>
                    </div>
                  );
                })()
              ) : (
                <p className="mt-3 rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground" role="note">
                  {readOnlyNote ?? "This stall is reserved."}
                </p>
              )
            ) : readOnly ? (
              <p className="mt-3 rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground" role="note">
                {readOnlyNote ?? "You can't reserve a stall right now."}
              </p>
            ) : (
              <>
                <Button className="mt-3 h-12 w-full gap-2" onClick={() => onSelectStall(selectedStall.id)} disabled={selecting}>
                  <Store className="w-4 h-4" />
                  {selecting ? "Reserving..." : "Reserve this stall"}
                </Button>
                <p className="mt-2 text-center text-xs text-muted-foreground">We hold it for 1 hour while you review and pay.</p>
              </>
            )}
          </div>
        )}
      </div>
      {canPostcard && myStall && brand && event && (
        <StallPostcardDialog
          open={postcardOpen}
          onOpenChange={setPostcardOpen}
          capture={capture}
          text={{
            name: brand.name?.trim() || "Visit our stall",
            where: `Find us at Stall ${myStall.code ?? myStall.id.slice(0, 6)}, ${floorPlan.name}`,
            when: `${event.name} · ${formatDateRange(event.startDate, event.endDate)}`,
          }}
          link={linkEventId ? `${window.location.origin}${getStallPath(linkEventId, myStall.id)}` : null}
          qrUrl={linkEventId ? `/api/public/events/${encodeURIComponent(linkEventId)}/qr.png?stall=${encodeURIComponent(myStall.id)}&source=postcard` : null}
          logoUrl={brand.logoUrl ? resolveAssetUrl(brand.logoUrl) : null}
          accent={brand.primaryColor && /^#[0-9a-f]{6}$/i.test(brand.primaryColor) ? brand.primaryColor : null}
          fileName={`${(brand.name ?? "stall").replace(/[^\w-]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "stall"}-${(myStall.code ?? "stall").toLowerCase()}.png`}
        />
      )}
    </TooltipProvider>
  );
}
