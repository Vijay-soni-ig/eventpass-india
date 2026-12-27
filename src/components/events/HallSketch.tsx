import { useMemo } from "react";
import { mapBounds, placeSeats, sectionBoxes, sectionNameTops, type MapPoint, type MapSeat, type SeatLayout } from "@/lib/seatMap";

const SEAT = 28;
/** How much of the hall is shown to each side of the point it is centred on, in map units. */
const AROUND = 190;

/** A picture of a hall to look at, not to press: the stage, the seats and the names of the sections. */
export default function HallSketch({ seats, layout, label, seatClass, marked, around, className = "" }: {
  seats: MapSeat[];
  layout: SeatLayout;
  /** What the picture shows, for someone who can't see it. */
  label: string;
  seatClass: (seat: MapSeat) => string;
  /** The seat with a ring around it. */
  marked?: string;
  /** Show only the seats around the marked one, each with its row and number. */
  around?: boolean;
  className?: string;
}) {
  const placed = useMemo(() => placeSeats(seats, layout), [seats, layout]);
  const boxes = useMemo(() => sectionBoxes(placed), [placed]);
  const nameTops = useMemo(() => sectionNameTops(placed, boxes), [placed, boxes]);
  const whole = useMemo(() => mapBounds(placed, { ...layout, plan: null }), [placed, layout]);
  const mine = placed.find((seat) => seat.id === marked);
  const centre: MapPoint | null = around && mine ? { x: mine.px, y: mine.py } : null;
  const view = centre
    ? { x: centre.x - AROUND, y: centre.y - AROUND * 0.75, width: AROUND * 2, height: AROUND * 1.5 }
    : { x: whole.minX - 20, y: whole.minY - 20, width: whole.maxX - whole.minX + 40, height: whole.maxY - whole.minY + 40 };
  const shown = centre ? placed.filter((seat) => Math.abs(seat.px - centre.x) < AROUND + SEAT && Math.abs(seat.py - centre.y) < AROUND) : placed;
  /** Text and rings keep about the same size on the screen, however large the hall is. */
  const unit = view.width / 400;
  const fit = (text: string, width: number, size: number) => Math.min(size * unit, Math.max(width / (text.length * 0.58), 6 * unit));

  return (
    <svg role="img" aria-label={label} viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`} className={`w-full rounded-lg border bg-secondary/30 ${className}`}>
      <rect x={layout.stageX} y={layout.stageY} width={layout.stageWidth} height={layout.stageHeight} rx={10} className="fill-muted stroke-border" strokeWidth={1.5} />
      <text x={layout.stageX + layout.stageWidth / 2} y={layout.stageY + layout.stageHeight / 2} textAnchor="middle" dominantBaseline="central" fontSize={fit(layout.stageLabel, layout.stageWidth, 13)} fontWeight={600} className="fill-muted-foreground">{layout.stageLabel}</text>
      {shown.map((seat) => <rect key={seat.id} data-seat={seat.id} x={seat.px - SEAT / 2} y={seat.py - SEAT / 2} width={SEAT} height={SEAT} rx={7} strokeWidth={1.5} className={seatClass(seat)} />)}
      {centre && shown.map((seat) => (
        <text key={seat.id} x={seat.px} y={seat.py} textAnchor="middle" dominantBaseline="central" fontSize={`${seat.row}${seat.number}`.length > 3 ? 8 : 11} fontWeight={600} className={seat.id === marked ? "fill-primary-foreground" : "fill-foreground"}>
          {seat.row}{/\d$/.test(seat.row) ? "-" : ""}{seat.number}
        </text>
      ))}
      {!centre && boxes.map((box) => (
        <text key={box.key} x={(box.minX + box.maxX) / 2} y={(nameTops.get(box.key) ?? box.minY) - 6} textAnchor="middle" fontSize={fit(box.section, (box.maxX - box.minX) * 1.3, 12)} fontWeight={600} strokeWidth={3 * unit} strokeLinejoin="round" paintOrder="stroke" className="fill-foreground stroke-background">{box.section}</text>
      ))}
      {mine && (
        <g>
          {!centre && <circle cx={mine.px} cy={mine.py} r={Math.max(SEAT / 2, 4.5 * unit)} className="fill-primary" />}
          <circle cx={mine.px} cy={mine.py} r={Math.max(SEAT * (centre ? 0.76 : 0.9), centre ? 0 : 10 * unit)} fill="none" strokeWidth={2.5 * unit} className="stroke-foreground" />
        </g>
      )}
    </svg>
  );
}
