import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Maximize2, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { resolveAssetUrl } from "@/lib/utils";
import { fitView, mapBounds, sectionBoxes, zoomAt, type PlacedSeat, type SeatLayout, type ViewState } from "@/lib/seatMap";

/** What the owner of the canvas can do with the map when it is an editor. */
export interface SeatCanvasEditing {
  /** A whole section was dragged by (dx, dy) map units. */
  onSectionMoved: (section: string, ticketTypeId: string, dx: number, dy: number) => void;
  /** The stage was dragged to a new top-left corner. */
  onStageMoved: (x: number, y: number) => void;
  /** A pillar, rail or wall was dragged to a new place. */
  onObstacleMoved?: (id: string, x: number, y: number) => void;
  /** Set while the seating plan is being fitted: a drag anywhere then moves the plan, and nothing else. */
  onPlanMoved?: (x: number, y: number) => void;
}

interface Props {
  seats: PlacedSeat[];
  layout: SeatLayout;
  ariaLabel: string;
  seatClass: (seat: PlacedSeat) => string;
  textClass: (seat: PlacedSeat) => string;
  seatLabel: (seat: PlacedSeat) => string;
  isDisabled?: (seat: PlacedSeat) => boolean;
  isPressed?: (seat: PlacedSeat) => boolean;
  onSeatClick: (seat: PlacedSeat) => void;
  editing?: SeatCanvasEditing;
  heightClass?: string;
}

const SEAT = 28;
const TAP_DISTANCE = 5;

type Gesture =
  | { kind: "pan"; startX: number; startY: number; view: ViewState }
  | { kind: "section"; key: string; section: string; ticketTypeId: string; startX: number; startY: number }
  | { kind: "plan"; startX: number; startY: number }
  | { kind: "obstacle"; id: string; startX: number; startY: number }
  | { kind: "stage"; startX: number; startY: number };

/**
 * A hall drawn as SVG: the stage, then each section of seats where the organizer put it. Drag to move around, pinch or use
 * the buttons to zoom, and tap a seat. In editing mode a whole section or the stage can be dragged to a new place.
 */
export default function SeatCanvas({ seats, layout, ariaLabel, seatClass, textClass, seatLabel, isDisabled, isPressed, onSeatClick, editing, heightClass = "h-[28rem]" }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [view, setView] = useState<ViewState>({ scale: 1, tx: 0, ty: 0 });
  const [sectionOffset, setSectionOffset] = useState<{ key: string; dx: number; dy: number } | null>(null);
  const [stageOffset, setStageOffset] = useState<{ dx: number; dy: number } | null>(null);
  const [planOffset, setPlanOffset] = useState<{ dx: number; dy: number } | null>(null);
  const [obstacleOffset, setObstacleOffset] = useState<{ id: string; dx: number; dy: number } | null>(null);
  /** The seating plan the view was fitted to, or "" without one; null before the first fit. */
  const fitted = useRef<string | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<Gesture | null>(null);
  const pinch = useRef<{ distance: number; view: ViewState } | null>(null);
  const moved = useRef(false);

  const box = useMemo(() => mapBounds(seats, layout), [seats, layout]);

  useLayoutEffect(() => {
    const node = wrapRef.current;
    if (!node) return;
    const measure = () => setSize({ width: node.clientWidth, height: node.clientHeight });
    measure();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    observer?.observe(node);
    return () => observer?.disconnect();
  }, []);

  // Fit the hall once it has a size and something to show, and again for another seating plan; later updates (polling,
  // edits) never move the view.
  const plan = layout.plan;
  useEffect(() => {
    if (size.width === 0 || (seats.length === 0 && !plan)) return;
    if (fitted.current === (plan?.url ?? "")) return;
    const first = fitted.current === null;
    fitted.current = plan?.url ?? "";
    if (first || plan) setView(fitView(box, size.width, size.height));
  }, [box, plan, seats.length, size.height, size.width]);

  // New seat data means any drag preview has been replaced by the saved place.
  useEffect(() => { setSectionOffset(null); setStageOffset(null); setPlanOffset(null); setObstacleOffset(null); }, [seats, layout]);

  const zoomBy = useCallback((factor: number) => setView((current) => zoomAt(current, factor, size.width / 2, size.height / 2)), [size.height, size.width]);
  const reset = useCallback(() => setView(fitView(box, size.width, size.height)), [box, size.height, size.width]);

  const boxes = useMemo(() => sectionBoxes(seats), [seats]);

  const start = (event: ReactPointerEvent, next: Gesture | null) => {
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    moved.current = false;
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = { distance: Math.hypot(a.x - b.x, a.y - b.y), view };
      gesture.current = null;
    } else {
      gesture.current = next ?? { kind: "pan", startX: event.clientX, startY: event.clientY, view };
    }
    const onMove = (e: PointerEvent) => {
      if (!pointers.current.has(e.pointerId)) return;
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch.current && pointers.current.size >= 2) {
        const [a, b] = [...pointers.current.values()];
        const distance = Math.hypot(a.x - b.x, a.y - b.y);
        const rect = wrapRef.current?.getBoundingClientRect();
        const cx = (a.x + b.x) / 2 - (rect?.left ?? 0);
        const cy = (a.y + b.y) / 2 - (rect?.top ?? 0);
        moved.current = true;
        setView(zoomAt(pinch.current.view, distance / Math.max(pinch.current.distance, 1), cx, cy));
        return;
      }
      const g = gesture.current;
      if (!g) return;
      const dxPx = e.clientX - g.startX;
      const dyPx = e.clientY - g.startY;
      if (Math.hypot(dxPx, dyPx) > TAP_DISTANCE) moved.current = true;
      if (!moved.current) return;
      if (g.kind === "pan") setView({ ...g.view, tx: g.view.tx + dxPx, ty: g.view.ty + dyPx });
      else if (g.kind === "section") setSectionOffset({ key: g.key, dx: dxPx / view.scale, dy: dyPx / view.scale });
      else if (g.kind === "plan") setPlanOffset({ dx: dxPx / view.scale, dy: dyPx / view.scale });
      else if (g.kind === "obstacle") setObstacleOffset({ id: g.id, dx: dxPx / view.scale, dy: dyPx / view.scale });
      else setStageOffset({ dx: dxPx / view.scale, dy: dyPx / view.scale });
    };
    const onUp = (e: PointerEvent) => {
      pointers.current.delete(e.pointerId);
      if (pointers.current.size < 2) pinch.current = null;
      const g = gesture.current;
      if (pointers.current.size === 0) {
        if (g && moved.current && editing) {
          const dx = (e.clientX - g.startX) / view.scale;
          const dy = (e.clientY - g.startY) / view.scale;
          if (g.kind === "section") editing.onSectionMoved(g.section, g.ticketTypeId, Math.round(dx), Math.round(dy));
          if (g.kind === "plan" && plan) editing.onPlanMoved?.(Math.round(plan.x + dx), Math.round(plan.y + dy));
          const thing = g.kind === "obstacle" && layout.obstacles.find((candidate) => candidate.id === g.id);
          if (thing) editing.onObstacleMoved?.(thing.id, Math.round(thing.x + dx), Math.round(thing.y + dy));
          if (g.kind === "stage") editing.onStageMoved(Math.round(layout.stageX + dx), Math.round(layout.stageY + dy));
        }
        gesture.current = null;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const onWheel = (event: React.WheelEvent) => {
    // Only with Ctrl or Cmd, so scrolling the page over the map still works.
    if (!event.ctrlKey && !event.metaKey) return;
    const rect = wrapRef.current?.getBoundingClientRect();
    setView((current) => zoomAt(current, event.deltaY < 0 ? 1.15 : 1 / 1.15, event.clientX - (rect?.left ?? 0), event.clientY - (rect?.top ?? 0)));
  };

  const onSeatKey = (event: KeyboardEvent, seat: PlacedSeat) => {
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSeatClick(seat); }
  };

  /** Sections and the stage can be dragged. */
  const arranging = !!editing && !editing.onPlanMoved;
  const showNumbers = view.scale >= 0.45;
  const stageX = layout.stageX + (stageOffset?.dx ?? 0);
  const stageY = layout.stageY + (stageOffset?.dy ?? 0);

  return (
    <div className="relative">
      <div className="absolute right-2 top-2 z-10 flex gap-1 rounded-md border bg-background/90 p-1 shadow-sm">
        <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label="Zoom in" onClick={() => zoomBy(1.3)}><ZoomIn className="h-4 w-4" /></Button>
        <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label="Zoom out" onClick={() => zoomBy(1 / 1.3)}><ZoomOut className="h-4 w-4" /></Button>
        <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label="Show the whole hall" onClick={reset}><Maximize2 className="h-4 w-4" /></Button>
      </div>
      <div
        ref={wrapRef}
        className={`${heightClass} w-full overflow-hidden rounded-lg border bg-secondary/30 touch-none select-none`}
        onWheel={onWheel}
      >
        <svg
          role="group"
          aria-label={ariaLabel}
          width={size.width}
          height={size.height}
          className={editing ? "cursor-grab" : "cursor-grab active:cursor-grabbing"}
          onPointerDown={(event) => start(event, editing?.onPlanMoved ? { kind: "plan", startX: event.clientX, startY: event.clientY } : null)}
        >
          <g transform={`translate(${view.tx} ${view.ty}) scale(${view.scale})`}>
            {plan && (
              <image
                href={resolveAssetUrl(plan.url)} x={plan.x + (planOffset?.dx ?? 0)} y={plan.y + (planOffset?.dy ?? 0)} width={plan.width} height={plan.width / plan.aspect}
                opacity={plan.opacity / 100} preserveAspectRatio="none" className="pointer-events-none" data-seating-plan
              />
            )}
            <g
              onPointerDown={arranging ? (event) => { event.stopPropagation(); start(event, { kind: "stage", startX: event.clientX, startY: event.clientY }); } : undefined}
              className={editing ? "cursor-move" : undefined}
            >
              <rect x={stageX} y={stageY} width={layout.stageWidth} height={layout.stageHeight} rx={10} className={`fill-muted stroke-border ${editing ? "stroke-primary" : ""}`} strokeDasharray={editing ? "6 4" : undefined} />
              <text x={stageX + layout.stageWidth / 2} y={stageY + layout.stageHeight / 2} textAnchor="middle" dominantBaseline="middle" fontSize={16} fontWeight={600} className="fill-muted-foreground pointer-events-none">{layout.stageLabel}</text>
            </g>

            {boxes.map((section) => {
              const dx = sectionOffset?.key === section.key ? sectionOffset.dx : 0;
              const dy = sectionOffset?.key === section.key ? sectionOffset.dy : 0;
              return (
                <g key={section.key} transform={`translate(${dx} ${dy})`}>
                  {arranging && (
                    <rect
                      x={section.minX - 8} y={section.minY - 36} width={section.maxX - section.minX + 16} height={section.maxY - section.minY + 44} rx={8}
                      className="fill-transparent stroke-primary/40 cursor-move" strokeDasharray="6 4"
                      onPointerDown={(event) => { event.stopPropagation(); start(event, { kind: "section", key: section.key, section: section.section, ticketTypeId: section.ticketTypeId, startX: event.clientX, startY: event.clientY }); }}
                    />
                  )}
                  <text x={(section.minX + section.maxX) / 2} y={section.minY - 14} textAnchor="middle" fontSize={14} fontWeight={600} className="fill-foreground pointer-events-none">{section.section}</text>
                  {seats.filter((seat) => `${seat.ticketTypeId}|${seat.section}` === section.key).map((seat) => {
                    const disabled = isDisabled?.(seat) ?? false;
                    return (
                      <g
                        key={seat.id}
                        role="button"
                        tabIndex={disabled ? -1 : 0}
                        aria-label={seatLabel(seat)}
                        aria-pressed={isPressed ? isPressed(seat) : undefined}
                        aria-disabled={disabled || undefined}
                        className={`group outline-none ${disabled && !editing ? "cursor-not-allowed" : "cursor-pointer"}`}
                        onKeyDown={(event) => onSeatKey(event, seat)}
                        onPointerDown={arranging ? (event) => { event.stopPropagation(); start(event, { kind: "section", key: section.key, section: section.section, ticketTypeId: section.ticketTypeId, startX: event.clientX, startY: event.clientY }); } : undefined}
                        onClick={() => { if (moved.current) return; if (!disabled || editing) onSeatClick(seat); }}
                      >
                        <rect x={seat.px - SEAT / 2} y={seat.py - SEAT / 2} width={SEAT} height={SEAT} rx={7} strokeWidth={1.5} className={`${seatClass(seat)} group-focus-visible:stroke-ring`} />
                        {showNumbers && <text x={seat.px} y={seat.py} textAnchor="middle" dominantBaseline="central" fontSize={12} fontWeight={600} className={`${textClass(seat)} pointer-events-none`}>{seat.number}</text>}
                        {seat.accessible && <circle cx={seat.px + SEAT / 2 - 2} cy={seat.py - SEAT / 2 + 2} r={5} className="fill-info stroke-background pointer-events-none" strokeWidth={1.5} />}
                        {seat.limitedView && <circle cx={seat.px + SEAT / 2 - 2} cy={seat.py + SEAT / 2 - 2} r={5} className="fill-warning stroke-background pointer-events-none" strokeWidth={1.5} />}
                        {seat.companionOf && <circle cx={seat.px + SEAT / 2 - 2} cy={seat.py - SEAT / 2 + 2} r={5} className="fill-success stroke-background pointer-events-none" strokeWidth={1.5} />}
                      </g>
                    );
                  })}
                </g>
              );
            })}

            {layout.obstacles.map(({ id, x, y, width, depth, turn, kind }) => {
              const offset = obstacleOffset?.id === id ? obstacleOffset : { dx: 0, dy: 0 };
              return (
                <rect
                  key={id} data-obstacle={kind} x={-width / 2} y={-depth / 2} width={width} height={depth} rx={2} strokeWidth={1.5}
                  transform={`translate(${x + offset.dx} ${y + offset.dy}) rotate(${turn})`}
                  className={`fill-foreground/70 stroke-background ${arranging ? "cursor-move" : "pointer-events-none"}`}
                  onPointerDown={arranging ? (event) => { event.stopPropagation(); start(event, { kind: "obstacle", id, startX: event.clientX, startY: event.clientY }); } : undefined}
                />
              );
            })}
          </g>
        </svg>
      </div>
    </div>
  );
}
