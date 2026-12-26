import { useLayoutEffect, useRef, useState } from "react";
import { Maximize, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import type { Obstacle } from "./floorPlanGeometry";

/** What the import does with a box, which decides its colour. */
export type PreviewState = "new" | "existing" | "stay" | "fix" | "check" | "out";

export interface PreviewBox {
  id: string;
  code: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  state: PreviewState;
}

/** Colour and legend text of every state; the swatch is the same colour for the legend. */
const STATES: Record<PreviewState, { text: string; box: string; swatch: string }> = {
  new: { text: "New stall", box: "fill-primary/20 stroke-primary", swatch: "bg-primary/20 border-primary" },
  existing: { text: "Existing stall, placed or moved", box: "fill-success/30 stroke-success", swatch: "bg-success/30 border-success" },
  stay: { text: "Existing stall, not moved", box: "fill-muted-foreground/20 stroke-muted-foreground", swatch: "bg-muted-foreground/20 border-muted-foreground" },
  check: { text: "Check the number", box: "fill-warning/30 stroke-warning", swatch: "bg-warning/30 border-warning" },
  fix: { text: "Needs fixing", box: "fill-destructive/30 stroke-destructive", swatch: "bg-destructive/30 border-destructive" },
  out: { text: "Left out", box: "fill-transparent stroke-muted-foreground/50", swatch: "bg-transparent border-muted-foreground/50" },
};
const OBSTACLE = "fill-muted-foreground/10 stroke-muted-foreground/50";

const MIN_ZOOM = 1;
const MAX_ZOOM = 6;
const ZOOM_STEP = 1.5;

const turned = (b: Obstacle) => (b.rotation ? `rotate(${b.rotation} ${b.x + b.width / 2} ${b.y + b.height / 2})` : undefined);

interface ImportPreviewProps {
  boxes: PreviewBox[];
  /** What is already on the plan, drawn dashed. */
  obstacles: Obstacle[];
  /** The plan picture under the boxes, in canvas units. */
  picture: { url: string; x: number; y: number; width: number; height: number } | null;
  canvasWidth: number;
  canvasHeight: number;
  label: string;
  hovered: string | null;
  onHover: (id: string | null) => void;
  /** A box was clicked: show that stall in the list. */
  onPick: (id: string) => void;
}

export function ImportPreview({ boxes, obstacles, picture, canvasWidth, canvasHeight, label, hovered, onHover, onPick }: ImportPreviewProps) {
  const [zoom, setZoom] = useState(1);
  const viewRef = useRef<HTMLDivElement>(null);
  // The point in the middle of the view (as a share of the whole plan) stays in the middle when zooming.
  const centre = useRef<{ x: number; y: number } | null>(null);

  function zoomTo(next: number) {
    const view = viewRef.current;
    if (view) centre.current = { x: (view.scrollLeft + view.clientWidth / 2) / view.scrollWidth, y: (view.scrollTop + view.clientHeight / 2) / view.scrollHeight };
    setZoom(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next)));
  }
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view || !centre.current) return;
    view.scrollLeft = centre.current.x * view.scrollWidth - view.clientWidth / 2;
    view.scrollTop = centre.current.y * view.scrollHeight - view.clientHeight / 2;
    centre.current = null;
  }, [zoom]);

  const shown = new Set(boxes.map((b) => b.state));
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label>Preview</Label>
        <div className="flex items-center gap-1">
          <Button type="button" size="icon" variant="ghost" className="h-9 w-9 sm:h-7 sm:w-7" aria-label="Zoom out the preview" disabled={zoom <= MIN_ZOOM} onClick={() => zoomTo(zoom / ZOOM_STEP)}>
            <ZoomOut className="w-4 h-4" />
          </Button>
          <span className="text-xs tabular-nums w-10 text-center" aria-live="polite">
            {Math.round(zoom * 100)}%
          </span>
          <Button type="button" size="icon" variant="ghost" className="h-9 w-9 sm:h-7 sm:w-7" aria-label="Zoom in the preview" disabled={zoom >= MAX_ZOOM} onClick={() => zoomTo(zoom * ZOOM_STEP)}>
            <ZoomIn className="w-4 h-4" />
          </Button>
          <Button type="button" size="sm" variant="ghost" className="h-9 px-3 text-xs sm:h-7 sm:px-2" disabled={zoom === 1} onClick={() => zoomTo(1)}>
            <Maximize className="w-4 h-4 mr-1" />
            Fit
          </Button>
        </div>
      </div>
      <div
        ref={viewRef}
        className="overflow-auto rounded-lg border border-border bg-muted/30 max-h-[60vh]"
        // Reachable by keyboard only when there is something to scroll.
        {...(zoom > 1 ? { tabIndex: 0, role: "group", "aria-label": "Zoomed preview, scroll to see the rest" } : {})}
      >
        <svg viewBox={`0 0 ${canvasWidth} ${canvasHeight}`} className="block mx-auto" style={{ width: `calc(${zoom} * min(100%, (60vh - 2px) * ${canvasWidth / canvasHeight}))` }} role="img" aria-label={label}>
          {picture && <image href={picture.url} x={picture.x} y={picture.y} width={picture.width} height={picture.height} opacity={0.55} preserveAspectRatio="none" />}
          {obstacles.map((b, i) => (
            <rect key={`existing-${i}`} transform={turned(b)} x={b.x} y={b.y} width={b.width} height={b.height} className={OBSTACLE} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" aria-hidden="true" />
          ))}
          {boxes.map((b) => (
            <rect
              key={b.id}
              data-box={b.id}
              x={b.x}
              y={b.y}
              width={b.width}
              height={b.height}
              transform={turned(b)}
              onClick={() => onPick(b.id)}
              onMouseEnter={() => onHover(b.id)}
              onMouseLeave={() => onHover(null)}
              aria-hidden="true"
              className={cn("stroke-1 cursor-pointer hover:stroke-2", hovered === b.id && "stroke-[3]", STATES[b.state].box)}
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {boxes
            .filter((b) => b.state !== "out" && b.code && Math.min(b.width, b.height) >= 12)
            .map((b) => (
              <text
                key={b.id}
                x={b.x + b.width / 2}
                y={b.y + b.height / 2}
                fontSize={Math.min(16, Math.max(6, Math.min(b.width, b.height) * 0.4))}
                textAnchor="middle"
                dominantBaseline="central"
                className="fill-foreground font-medium pointer-events-none"
                paintOrder="stroke"
                stroke="hsl(var(--background))"
                strokeWidth={2}
              >
                {b.code}
              </text>
            ))}
        </svg>
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Preview colours">
        {(Object.keys(STATES) as PreviewState[])
          .filter((state) => shown.has(state))
          .map((state) => (
            <li key={state} className="flex items-center gap-1.5">
              <span className={cn("h-3 w-3 shrink-0 rounded border", STATES[state].swatch)} />
              {STATES[state].text}
            </li>
          ))}
        {obstacles.length > 0 && (
          <li className="flex items-center gap-1.5">
            <span className="h-3 w-3 shrink-0 rounded border border-dashed bg-muted-foreground/10 border-muted-foreground/50" />
            Already on the plan
          </li>
        )}
      </ul>
    </div>
  );
}
