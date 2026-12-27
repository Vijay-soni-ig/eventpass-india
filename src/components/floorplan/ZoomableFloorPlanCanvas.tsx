import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Footprints, Maximize, RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react";
import { toast } from "sonner";
import { LoadBoundary } from "@/components/LoadBoundary";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { FloorPlanBackground, type BackgroundSettings } from "@/components/floorplan/FloorPlanBackground";
import { PICTURE_ATTRIBUTE } from "@/components/floorplan/mapClear";
import { smoothScroll } from "@/lib/smoothScroll";
import { listenForZoom } from "@/lib/zoomWheel";
import { useMapViewCount } from "@/lib/mapViews";
import { canUseWebGL, retryHallView3D } from "@/components/floorplan/hallView3dSupport";

interface ZoomableFloorPlanCanvasProps {
  canvasWidth: number;
  canvasHeight: number;
  backgroundUrl?: string | null;
  /** Opacity, brightness and fit for the background image (defaults: untouched). */
  background?: Omit<BackgroundSettings, "url">;
  /** Stall markers, positioned absolutely in canvas units. */
  children: ReactNode;
  /** Boxes (canvas units) drawn in the minimap; the minimap appears once the plan is zoomed in. */
  overview?: OverviewBox[];
  /** Centre the view on this canvas point (zooming in if needed) whenever `token` changes. */
  focus?: PlanFocus | null;
  /**
   * The same plan as a 3D hall. When given (and the browser can draw WebGL) a 2D / 3D switch appears;
   * the 3D view gets "reset view" requests and the same focus requests as the 2D map.
   */
  view3d?: (controls: View3DControls) => ReactNode;
  /** Controls 2D / 3D from the page (e.g. a "see it in 3D" button); otherwise the switch keeps its own state. */
  viewMode?: "2d" | "3d";
  onViewModeChange?: (mode: "2d" | "3d") => void;
  /** Controls walking from the page (e.g. "Walk my route"); otherwise the toolbar keeps its own state. */
  walking?: boolean;
  onWalkingChange?: (walking: boolean) => void;
  /**
   * How tall the plan may be: "tall" fills most of the screen; "over-card" leaves room for a StallDetailsCard under
   * it, so both fit on one screen; "beside-card" does that until the card stands beside the plan (`xl`).
   */
  frame?: "tall" | "over-card" | "beside-card";
  /** A card at the bottom of the screen lies over the plan now: the buttons over it move to where they can be seen. */
  covered?: boolean;
  /** The published floor plan whose looks are counted for the organizer; left out where the organizer looks at it. */
  countViewsOf?: string;
}

export interface View3DControls {
  /** Changes when the person presses "Reset view". */
  resetToken: number;
  focus: { x: number; y: number; token: number } | null;
  /** Walking the aisles: switched from the toolbar, ended by the view itself on Esc. */
  walk: { walking: boolean; onWalkingChange: (walking: boolean) => void };
  /** The device took the 3D graphics away: back to the flat map. */
  onLost: () => void;
}

export interface PlanFocus {
  x: number;
  y: number;
  /** The shorter side of what is there, in canvas units: the 2D map zooms in until it can be read and tapped. */
  size?: number;
  token: number;
}

export interface OverviewBox {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Drawn stronger, e.g. the stall the exhibitor is looking at or a search match. */
  emphasis?: boolean;
}

const READABLE_PX = 40;

const MIN_ZOOM = 1;
const MAX_ZOOM = 6;
const ZOOM_STEP = 1.4;
// Matches the p-4 padding around the canvas inside the scroll container.
const PADDING = 32;
/** A mouse that moves less than this while pressed is a click. */
const DRAG_FROM_PX = 5;
// In the visitor's full-screen map (VisitorHallMap) the plan takes the window's height, less the controls above it.
const FULL_SCREEN_HEIGHT = "group-data-[full=true]/map:h-[calc(100dvh-15rem)] group-data-[full=true]/map:min-h-64 md:group-data-[full=true]/map:h-[calc(100dvh-13rem)]";

// Written out in full: Tailwind only finds whole class names. On a phone a hall wider than deep leaves a tall frame half empty.
const FRAME_2D = { tall: "max-h-[44svh] sideways:max-h-[75vh] md:max-h-[75vh]", "over-card": "max-h-[42svh] sideways:max-h-[58svh] md:max-h-[58svh]", "beside-card": "max-h-[42svh] sideways:max-h-[58svh] md:max-h-[58svh] xl:max-h-[75vh]" };
const FRAME_3D = { tall: "h-[58svh] sideways:h-[75vh] md:h-[75vh]", "tall-wide": "h-[46svh] sideways:h-[75vh] md:h-[75vh]", "over-card": "h-[42svh] sideways:h-[58svh] md:h-[58svh]", "beside-card": "h-[42svh] sideways:h-[58svh] md:h-[58svh] xl:h-[75vh]" };

function clampZoom(value: number, max: number): number {
  return Math.min(max, Math.max(MIN_ZOOM, value));
}

/**
 * Read-only floor plan viewport shared by the public map and the exhibitor
 * stall picker. The plan starts fitted to the available width (an overview),
 * and can be zoomed with the buttons or a two-finger pinch and panned by
 * scrolling, so stalls stay tappable on a phone even when the plan is a
 * thousand canvas units wide.
 */
export function ZoomableFloorPlanCanvas({ canvasWidth, canvasHeight, backgroundUrl, background, children, overview, focus, view3d, viewMode, onViewModeChange, walking: walkingProp, onWalkingChange, frame = "tall", covered = false, countViewsOf }: ZoomableFloorPlanCanvasProps) {
  const [ownMode, setOwnMode] = useState<"2d" | "3d">("2d");
  const mode = viewMode ?? ownMode;
  const setMode = (next: "2d" | "3d") => {
    setOwnMode(next);
    onViewModeChange?.(next);
  };
  const leave3d = (why: string) => {
    setMode("2d");
    toast.info(why);
  };
  const [resetToken, setResetToken] = useState(0);
  const offer3d = !!view3d && canUseWebGL();
  const in3d = offer3d && mode === "3d";
  // A stall opened on the 2D map before switching is not flown to again: 3D opens on the whole hall. One asked for
  // while the plan is in 3D counts, even if the view is still loading (a search that opens another hall).
  const [entered, setEntered] = useState<{ in3d: boolean; focusToken?: number }>({ in3d });
  if (entered.in3d !== in3d) setEntered({ in3d, focusToken: in3d ? focus?.token : undefined });
  const focus3d = focus && focus.token !== entered.focusToken ? focus : null;
  // 3D is a large download: when it is the remembered view, it waits until the map is about to be seen.
  const frame3dRef = useRef<HTMLDivElement | null>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = frame3dRef.current;
    if (!in3d || near || !el) return;
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { rootMargin: "200px" });
    observer.observe(el);
    return () => observer.disconnect();
  }, [in3d, near]);
  const rootRef = useRef<HTMLDivElement | null>(null);
  useMapViewCount(rootRef, countViewsOf, in3d);
  const [ownWalking, setOwnWalking] = useState(false);
  const walking = in3d && (walkingProp ?? ownWalking);
  const setWalking = useCallback(
    (next: boolean) => {
      setOwnWalking(next);
      onWalkingChange?.(next);
    },
    [onWalkingChange]
  );
  useEffect(() => {
    if (!in3d && (walkingProp ?? ownWalking)) setWalking(false);
  }, [in3d, walkingProp, ownWalking, setWalking]);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [fitScale, setFitScale] = useState(1);
  const [zoom, setZoom] = useState(1);
  const scale = fitScale * zoom;
  // A very large plan can always be brought to its full size.
  const maxZoom = Math.max(MAX_ZOOM, 1 / fitScale);
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  // What part of the canvas the scroll box currently shows, in canvas units (for the minimap).
  const [viewport, setViewport] = useState<{ x: number; y: number; width: number; height: number } | null>(null);

  /** The zoom asked for last, which the picture may not show yet. */
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  // Canvas point to keep in its place across a zoom change; the middle of the box unless `left` and `top` say where.
  const anchor = useRef<{ x: number; y: number; left?: number; top?: number } | null>(null);
  const pinch = useRef<{ distance: number; zoom: number } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateScale = () => {
      const available = el.clientWidth - PADDING;
      if (available > 0) setFitScale(Math.min(1, available / canvasWidth));
    };
    updateScale();
    const observer = new ResizeObserver(updateScale);
    observer.observe(el);
    return () => observer.disconnect();
    // The 2D box is not there while the plan is in 3D, so it is measured again when it comes back.
  }, [canvasWidth, in3d]);

  // After the scale changes, restore the remembered centre so zooming feels anchored.
  useLayoutEffect(() => {
    const el = containerRef.current;
    const point = anchor.current;
    if (!el || !point) return;
    anchor.current = null;
    el.scrollLeft = Math.max(0, point.x * scale + PADDING / 2 - (point.left ?? el.clientWidth / 2));
    el.scrollTop = Math.max(0, point.y * scale + PADDING / 2 - (point.top ?? el.clientHeight / 2));
  }, [scale]);

  const updateViewport = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const s = scaleRef.current;
    if (!(s > 0)) return;
    setViewport({
      x: Math.max(0, (el.scrollLeft - PADDING / 2) / s),
      y: Math.max(0, (el.scrollTop - PADDING / 2) / s),
      width: Math.min(canvasWidth, el.clientWidth / s),
      height: Math.min(canvasHeight, el.clientHeight / s),
    });
  }, [canvasWidth, canvasHeight]);

  useEffect(() => {
    updateViewport();
  }, [scale, updateViewport]);

  // Jump to a point: zoom in when what is there would be too small, and always a little, then centre on it.
  useEffect(() => {
    if (!focus) return;
    const el = containerRef.current;
    if (!el) return;
    const targetZoom = clampZoom(Math.max(zoom, 2, focus.size ? READABLE_PX / (focus.size * fitScale) : 0), maxZoom);
    if (targetZoom !== zoom) {
      anchor.current = { x: focus.x, y: focus.y };
      setZoom(targetZoom);
    } else {
      const s = scaleRef.current;
      el.scrollTo({ left: Math.max(0, focus.x * s + PADDING / 2 - el.clientWidth / 2), top: Math.max(0, focus.y * s + PADDING / 2 - el.clientHeight / 2), behavior: smoothScroll() });
    }
    // Only a new token is a new request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.token]);

  function jumpFromMinimap(e: React.MouseEvent<HTMLDivElement>) {
    const el = containerRef.current;
    if (!el) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * canvasWidth;
    const y = ((e.clientY - rect.top) / rect.height) * canvasHeight;
    const s = scaleRef.current;
    el.scrollTo({ left: Math.max(0, x * s + PADDING / 2 - el.clientWidth / 2), top: Math.max(0, y * s + PADDING / 2 - el.clientHeight / 2) });
  }

  const changeZoom = useCallback(
    (next: number, clientX?: number, clientY?: number) => {
      const el = containerRef.current;
      const target = clampZoom(next, maxZoom);
      if (el && scale > 0 && target !== zoomRef.current) {
        const box = el.getBoundingClientRect();
        const left = clientX === undefined ? el.clientWidth / 2 : clientX - box.left;
        const top = clientY === undefined ? el.clientHeight / 2 : clientY - box.top;
        anchor.current = { x: (el.scrollLeft + left - PADDING / 2) / scale, y: (el.scrollTop + top - PADDING / 2) / scale, left, top };
      }
      zoomRef.current = target;
      setZoom(target);
    },
    [scale, maxZoom]
  );
  const changeZoomRef = useRef(changeZoom);
  changeZoomRef.current = changeZoom;

  // The mouse wheel zooms where the mouse is, and since it no longer scrolls the plan, the mouse can drag it.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const stopWheel = listenForZoom(el, (factor, clientX, clientY) => {
      const before = zoomRef.current;
      changeZoomRef.current(before * factor, clientX, clientY);
      // Only the whole plan lets the page scroll; at the nearest, a turn too many must not carry it away.
      return factor < 1 && zoomRef.current === before ? null : true;
    });
    let from: { x: number; y: number; left: number; top: number } | null = null;
    let dragged = false;
    const onDown = (event: PointerEvent) => {
      dragged = false;
      if (event.pointerType === "mouse" && event.button === 0) from = { x: event.clientX, y: event.clientY, left: el.scrollLeft, top: el.scrollTop };
    };
    const onMove = (event: PointerEvent) => {
      if (!from) return;
      const [dx, dy] = [event.clientX - from.x, event.clientY - from.y];
      dragged ||= Math.hypot(dx, dy) > DRAG_FROM_PX;
      if (dragged) el.scrollTo(from.left - dx, from.top - dy);
    };
    const onUp = () => {
      from = null;
    };
    // Letting go over a stall ends the drag; it doesn't open the stall.
    const onClick = (event: MouseEvent) => {
      if (!dragged) return;
      dragged = false;
      event.preventDefault();
      event.stopPropagation();
    };
    el.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    el.addEventListener("click", onClick, true);
    return () => {
      stopWheel();
      el.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      el.removeEventListener("click", onClick, true);
    };
    // The 2D box is not there while the plan is in 3D.
  }, [in3d]);

  function distance(touches: React.TouchList): number {
    const a = touches[0];
    const b = touches[1];
    return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  }

  return (
    // `data-card`: the buttons over the plan keep clear of the card that may lie over its bottom edge.
    <div ref={rootRef} data-card={frame !== "tall"} data-covered={covered} className="group/plan min-w-0 max-w-full space-y-2">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {offer3d && (
          <div className="mr-auto flex items-center gap-2" role="group" aria-label="Show the plan as">
            <Button type="button" size="sm" variant={in3d ? "outline" : "secondary"} aria-pressed={!in3d} className="h-11 md:h-8" onClick={() => setMode("2d")}>
              2D
            </Button>
            <Button type="button" size="sm" variant={in3d ? "secondary" : "outline"} aria-pressed={in3d} className="h-11 md:h-8" onClick={() => setMode("3d")}>
              3D
            </Button>
          </div>
        )}
        {in3d ? (
          <>
            {/* On phones on its own line under the buttons; held sideways, there is no height for it. */}
            <span className={`order-last basis-full text-xs text-muted-foreground sm:order-none sm:basis-auto ${walking ? "" : "sideways:hidden"}`}>{walking ? "Tap the floor or use the arrow keys to walk, drag to look, pinch or scroll to zoom, Esc to stop" : "Drag to turn, pinch or scroll to zoom"}</span>
            {/* One button that keeps its place (and keyboard focus) while its label switches. */}
            <Button type="button" size="sm" variant="outline" className="h-11 shrink-0 md:h-8" onClick={() => setWalking(!walking)}>
              {walking ? <X className="w-3.5 h-3.5 mr-1" /> : <Footprints className="w-3.5 h-3.5 mr-1" />}
              {walking ? "Stop walking" : "Walk the aisles"}
            </Button>
            {!walking && (
              <Button type="button" size="sm" variant="outline" className="h-11 shrink-0 md:h-8" onClick={() => setResetToken((t) => t + 1)}>
                <RotateCcw className="w-3.5 h-3.5 sm:mr-1" />
                <span className="sr-only sm:not-sr-only">Reset view</span>
              </Button>
            )}
          </>
        ) : (
          <>
        <span className={offer3d ? "text-xs text-muted-foreground" : "text-xs text-muted-foreground mr-auto"}>
          <span className="sm:hidden">Pinch or use + to zoom, drag to move</span>
          <span className="max-sm:hidden">Scroll to zoom, drag to move</span>
        </span>
        <Button type="button" size="icon" variant="outline" className="h-11 w-11 shrink-0 md:h-8 md:w-8" aria-label="Zoom out" disabled={zoom <= MIN_ZOOM} onClick={() => changeZoom(zoom / ZOOM_STEP)}>
          <ZoomOut className="w-4 h-4" />
        </Button>
        <span className="text-xs tabular-nums w-10 text-center" aria-live="polite">
          {Math.round(scale * 100)}%
        </span>
        <Button type="button" size="icon" variant="outline" className="h-11 w-11 shrink-0 md:h-8 md:w-8" aria-label="Zoom in" disabled={zoom >= maxZoom} onClick={() => changeZoom(zoom * ZOOM_STEP)}>
          <ZoomIn className="w-4 h-4" />
        </Button>
        <Button type="button" size="sm" variant="outline" className="h-11 shrink-0 md:h-8" onClick={() => changeZoom(1)} disabled={zoom === 1}>
          <Maximize className="w-3.5 h-3.5 mr-1" />
          Fit
        </Button>
          </>
        )}
      </div>

      {in3d && view3d ? (
        <div
          ref={frame3dRef}
          data-testid="floor-plan-3d"
          {...{ [PICTURE_ATTRIBUTE]: "" }}
          data-walking={walking}
          className={`relative ${FRAME_3D[frame === "tall" && canvasWidth > canvasHeight ? "tall-wide" : frame]} overflow-hidden rounded-xl border border-border bg-muted/30 ${FULL_SCREEN_HEIGHT}`}
          style={{ touchAction: "none" }}
        >
          <LoadBoundary
            fallback={null}
            onError={() => {
              retryHallView3D();
              leave3d(navigator.onLine ? "The 3D view could not be opened. Here is the flat map." : "The 3D view needs internet the first time. Here is the flat map.");
            }}
          >
            <Suspense fallback={<Skeleton className="h-full w-full rounded-xl" />}>
              {near ? view3d({ resetToken, focus: focus3d, walk: { walking, onWalkingChange: setWalking }, onLost: () => leave3d("This device stopped the 3D view. Here is the flat map.") }) : <Skeleton className="h-full w-full rounded-xl" />}
            </Suspense>
          </LoadBoundary>
        </div>
      ) : (
      <div className="relative">
      <div
        ref={containerRef}
        {...{ [PICTURE_ATTRIBUTE]: "" }}
        onScroll={updateViewport}
        // Keyboard users can reach the plan itself: arrow keys scroll it, + and - zoom, 0 fits it.
        tabIndex={0}
        role="group"
        aria-label="Floor plan. Use the arrow keys to move, plus and minus to zoom, 0 to fit."
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
          if (e.key === "+" || e.key === "=") {
            e.preventDefault();
            changeZoom(zoom * ZOOM_STEP);
          } else if (e.key === "-" || e.key === "_") {
            e.preventDefault();
            changeZoom(zoom / ZOOM_STEP);
          } else if (e.key === "0") {
            e.preventDefault();
            changeZoom(1);
          }
        }}
        className={`bg-muted/30 rounded-xl border border-border overflow-auto max-w-full select-none ${FRAME_2D[frame]} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-data-[full=true]/map:max-h-none ${FULL_SCREEN_HEIGHT}`}
        // touchAction: pinch is handled below, so the browser must not zoom the whole page.
        // contain: the canvas can be wider than the screen; it must scroll inside this box,
        // not widen a grid/flex parent (which would also make "fit" measure the wrong width).
        style={{ touchAction: "pan-x pan-y", contain: "inline-size" }}
        onTouchStart={(e) => {
          if (e.touches.length === 2) pinch.current = { distance: distance(e.touches), zoom };
        }}
        onTouchMove={(e) => {
          if (e.touches.length !== 2 || !pinch.current || pinch.current.distance === 0) return;
          const [a, b] = [e.touches[0], e.touches[1]];
          changeZoom(pinch.current.zoom * (distance(e.touches) / pinch.current.distance), (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
        }}
        onTouchEnd={(e) => {
          if (e.touches.length < 2) pinch.current = null;
        }}
      >
        <div className="p-4">
          <div style={{ width: canvasWidth * scale, height: canvasHeight * scale }}>
            <div
              className="relative bg-card border border-border rounded-lg"
              style={{
                width: canvasWidth,
                height: canvasHeight,
                transform: `scale(${scale})`,
                transformOrigin: "top left",
              }}
            >
              <FloorPlanBackground url={backgroundUrl} {...background} />
              {children}
            </div>
          </div>
        </div>
      </div>
      {overview && overview.length > 0 && zoom > 1.05 && viewport && (
        <div
          role="img"
          aria-label="Overview of the plan. Click to move the view."
          data-testid="floor-plan-minimap"
          className="absolute bottom-3 right-3 w-24 sm:w-36 max-xl:group-data-[card=true]/plan:bottom-auto max-xl:group-data-[card=true]/plan:top-3 group-data-[covered=true]/plan:bottom-auto group-data-[covered=true]/plan:top-3 cursor-pointer overflow-hidden rounded-md border border-border bg-card/90 shadow-md backdrop-blur"
          style={{ aspectRatio: `${canvasWidth} / ${canvasHeight}` }}
          onClick={jumpFromMinimap}
        >
          {overview.map((box, i) => (
            <div
              key={i}
              className={box.emphasis ? "absolute bg-primary" : "absolute bg-muted-foreground/40"}
              style={{
                left: `${(box.x / canvasWidth) * 100}%`,
                top: `${(box.y / canvasHeight) * 100}%`,
                width: `${Math.max(1, (box.width / canvasWidth) * 100)}%`,
                height: `${Math.max(1, (box.height / canvasHeight) * 100)}%`,
              }}
            />
          ))}
          <div
            className="absolute border-2 border-primary bg-primary/10"
            style={{
              left: `${(viewport.x / canvasWidth) * 100}%`,
              top: `${(viewport.y / canvasHeight) * 100}%`,
              width: `${(viewport.width / canvasWidth) * 100}%`,
              height: `${(viewport.height / canvasHeight) * 100}%`,
            }}
          />
        </div>
      )}
      </div>
      )}
    </div>
  );
}
