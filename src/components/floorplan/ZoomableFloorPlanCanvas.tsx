import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Footprints, Maximize, RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { FloorPlanBackground, type BackgroundSettings } from "@/components/floorplan/FloorPlanBackground";
import { canUseWebGL } from "@/components/floorplan/hallView3dSupport";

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
  focus?: { x: number; y: number; token: number } | null;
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
}

export interface View3DControls {
  /** Changes when the person presses "Reset view". */
  resetToken: number;
  focus: { x: number; y: number; token: number } | null;
  /** Walking the aisles: switched from the toolbar, ended by the view itself on Esc. */
  walk: { walking: boolean; onWalkingChange: (walking: boolean) => void };
}

export interface OverviewBox {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Drawn stronger, e.g. the stall the exhibitor is looking at or a search match. */
  emphasis?: boolean;
}

const MINIMAP_WIDTH = 150;

const MIN_ZOOM = 1;
const MAX_ZOOM = 6;
const ZOOM_STEP = 1.4;
// Matches the p-4 padding around the canvas inside the scroll container.
const PADDING = 32;

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));
}

/**
 * Read-only floor plan viewport shared by the public map and the exhibitor
 * stall picker. The plan starts fitted to the available width (an overview),
 * and can be zoomed with the buttons or a two-finger pinch and panned by
 * scrolling, so stalls stay tappable on a phone even when the plan is a
 * thousand canvas units wide.
 */
export function ZoomableFloorPlanCanvas({ canvasWidth, canvasHeight, backgroundUrl, background, children, overview, focus, view3d, viewMode, onViewModeChange, walking: walkingProp, onWalkingChange }: ZoomableFloorPlanCanvasProps) {
  const [ownMode, setOwnMode] = useState<"2d" | "3d">("2d");
  const mode = viewMode ?? ownMode;
  const setMode = (next: "2d" | "3d") => {
    setOwnMode(next);
    onViewModeChange?.(next);
  };
  const [resetToken, setResetToken] = useState(0);
  const offer3d = !!view3d && canUseWebGL();
  const in3d = offer3d && mode === "3d";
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
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  // What part of the canvas the scroll box currently shows, in canvas units (for the minimap).
  const [viewport, setViewport] = useState<{ x: number; y: number; width: number; height: number } | null>(null);

  // Canvas point to keep centred in the viewport across a zoom change.
  const anchor = useRef<{ x: number; y: number } | null>(null);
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
  }, [canvasWidth]);

  // After the scale changes, restore the remembered centre so zooming feels anchored.
  useLayoutEffect(() => {
    const el = containerRef.current;
    const point = anchor.current;
    if (!el || !point) return;
    anchor.current = null;
    el.scrollLeft = Math.max(0, point.x * scale + PADDING / 2 - el.clientWidth / 2);
    el.scrollTop = Math.max(0, point.y * scale + PADDING / 2 - el.clientHeight / 2);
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

  // Jump to a point: zoom in a little when fully zoomed out, then centre on it.
  useEffect(() => {
    if (!focus) return;
    const el = containerRef.current;
    if (!el) return;
    const targetZoom = Math.max(zoom, 2);
    if (targetZoom !== zoom) {
      anchor.current = { x: focus.x, y: focus.y };
      setZoom(clampZoom(targetZoom));
    } else {
      const s = scaleRef.current;
      el.scrollTo({ left: Math.max(0, focus.x * s + PADDING / 2 - el.clientWidth / 2), top: Math.max(0, focus.y * s + PADDING / 2 - el.clientHeight / 2), behavior: "smooth" });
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
    (next: number) => {
      const el = containerRef.current;
      if (el && scale > 0) {
        anchor.current = {
          x: (el.scrollLeft + el.clientWidth / 2 - PADDING / 2) / scale,
          y: (el.scrollTop + el.clientHeight / 2 - PADDING / 2) / scale,
        };
      }
      setZoom(clampZoom(next));
    },
    [scale]
  );

  function distance(touches: React.TouchList): number {
    const a = touches[0];
    const b = touches[1];
    return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  }

  return (
    <div className="min-w-0 max-w-full space-y-2">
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
            <span className="text-xs text-muted-foreground">{walking ? "Arrow keys or the buttons to walk, drag to look, Esc to stop" : "Drag to turn, pinch or scroll to zoom"}</span>
            {/* One button that keeps its place (and keyboard focus) while its label switches. */}
            <Button type="button" size="sm" variant="outline" className="h-11 shrink-0 md:h-8" onClick={() => setWalking(!walking)}>
              {walking ? <X className="w-3.5 h-3.5 mr-1" /> : <Footprints className="w-3.5 h-3.5 mr-1" />}
              {walking ? "Stop walking" : "Walk the aisles"}
            </Button>
            {!walking && (
              <Button type="button" size="sm" variant="outline" className="h-11 shrink-0 md:h-8" onClick={() => setResetToken((t) => t + 1)}>
                <RotateCcw className="w-3.5 h-3.5 mr-1" />
                Reset view
              </Button>
            )}
          </>
        ) : (
          <>
        <span className={offer3d ? "text-xs text-muted-foreground sm:hidden" : "text-xs text-muted-foreground mr-auto sm:hidden"}>Pinch or use + to zoom, drag to move</span>
        <Button type="button" size="icon" variant="outline" className="h-11 w-11 shrink-0 md:h-8 md:w-8" aria-label="Zoom out" disabled={zoom <= MIN_ZOOM} onClick={() => changeZoom(zoom / ZOOM_STEP)}>
          <ZoomOut className="w-4 h-4" />
        </Button>
        <span className="text-xs tabular-nums w-10 text-center" aria-live="polite">
          {Math.round(scale * 100)}%
        </span>
        <Button type="button" size="icon" variant="outline" className="h-11 w-11 shrink-0 md:h-8 md:w-8" aria-label="Zoom in" disabled={zoom >= MAX_ZOOM} onClick={() => changeZoom(zoom * ZOOM_STEP)}>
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
          data-testid="floor-plan-3d"
          className="relative h-[75vh] overflow-hidden rounded-xl border border-border bg-muted/30"
          style={{ touchAction: "none" }}
        >
          <Suspense fallback={<Skeleton className="h-full w-full rounded-xl" />}>{view3d({ resetToken, focus: focus ?? null, walk: { walking, onWalkingChange: setWalking } })}</Suspense>
        </div>
      ) : (
      <div className="relative">
      <div
        ref={containerRef}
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
        className="bg-muted/30 rounded-xl border border-border overflow-auto max-w-full max-h-[75vh] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        // touchAction: pinch is handled below, so the browser must not zoom the whole page.
        // contain: the canvas can be wider than the screen; it must scroll inside this box,
        // not widen a grid/flex parent (which would also make "fit" measure the wrong width).
        style={{ touchAction: "pan-x pan-y", contain: "inline-size" }}
        onTouchStart={(e) => {
          if (e.touches.length === 2) pinch.current = { distance: distance(e.touches), zoom };
        }}
        onTouchMove={(e) => {
          if (e.touches.length !== 2 || !pinch.current || pinch.current.distance === 0) return;
          changeZoom(pinch.current.zoom * (distance(e.touches) / pinch.current.distance));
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
          className="absolute bottom-3 right-3 cursor-pointer overflow-hidden rounded-md border border-border bg-card/90 shadow-md backdrop-blur"
          style={{ width: MINIMAP_WIDTH, height: (MINIMAP_WIDTH * canvasHeight) / canvasWidth }}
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
