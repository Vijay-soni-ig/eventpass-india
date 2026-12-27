import { lazy, Suspense, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronLeft, ChevronRight, LocateFixed, Maximize2, Minimize2, ZoomIn, ZoomOut } from "lucide-react";
import { canUseWebGL } from "@/components/floorplan/hallView3dSupport";
import { LoadBoundary } from "@/components/LoadBoundary";
import type { SeatViewHandle } from "@/components/events/three/SeatView3D";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { PlacedSeat, SeatLayout } from "@/lib/seatMap";
import { buildSeatHall, describeSeatView, photoForSeat } from "@/lib/seatView";
import { cn, resolveAssetUrl } from "@/lib/utils";

const SeatView3D = lazy(() => import("@/components/events/three/SeatView3D").then((m) => ({ default: m.SeatView3D })));

/** How far one press turns the head. */
const TURN = Math.PI / 12;
const TURNS: Record<string, [number, number]> = { ArrowLeft: [-TURN, 0], ArrowRight: [TURN, 0], ArrowUp: [0, TURN / 2], ArrowDown: [0, -TURN / 2] };
const TURN_BUTTONS = [
  { key: "ArrowLeft", label: "Look left", Icon: ArrowLeft },
  { key: "ArrowRight", label: "Look right", Icon: ArrowRight },
  { key: "ArrowUp", label: "Look up", Icon: ArrowUp },
  { key: "ArrowDown", label: "Look down", Icon: ArrowDown },
];

/** How much nearer one press brings the stage. */
const NEARER = 1.4;
const ZOOMS: Record<string, number> = { "+": NEARER, "=": NEARER, "-": 1 / NEARER, _: 1 / NEARER, "0": 0 };

/** The stage as seen from the given seats, one at a time: a 3D picture to look around in, and always in words too. */
export default function SeatViewDialog({ seats, layout, seatIds, choice, onClose }: {
  /** Every seat of the hall, as placed on the map. */
  seats: PlacedSeat[];
  layout: SeatLayout;
  /** The seats to look from; the first one is shown first. */
  seatIds: string[];
  /** Lets the visitor take the seat from here: what the button says for a seat, or null when it can't be chosen. */
  choice?: { label: (seat: PlacedSeat) => string | null; onChoose: (seat: PlacedSeat) => void };
  onClose: () => void;
}) {
  const [index, setIndex] = useState(0);
  /** A full hall is what the visitor will sit in; the heads in front are part of the view. */
  const [people, setPeople] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [large, setLarge] = useState(false);
  const [noPicture, setNoPicture] = useState(() => !canUseWebGL());
  const [wantsPhoto, setWantsPhoto] = useState(false);
  /** Photos that would not load; the 3D view stands in. */
  const [broken, setBroken] = useState<string[]>([]);
  const view = useRef<SeatViewHandle>(null);
  /** What opened the dialog; it has no trigger of its own, so the focus is given back by hand. */
  const [opener] = useState(() => document.activeElement);
  const hall = useMemo(() => buildSeatHall(seats, layout), [seats, layout]);
  const shown = seatIds[Math.min(index, seatIds.length - 1)];
  const seat = seats.find((candidate) => candidate.id === shown);
  const place = hall?.seats.find((candidate) => candidate.id === shown);
  if (!hall || !seat || !place) return null;
  const chooseLabel = choice?.label(seat) ?? null;
  const what = hall.stage.isScreen ? "screen" : "stage";
  const near = photoForSeat(layout.photos.filter((photo) => !broken.includes(photo.id)), hall, place);
  const photoShown = near !== null && (wantsPhoto || noPicture);

  const onKey = (event: KeyboardEvent) => {
    const turn = TURNS[event.key];
    const nearer = ZOOMS[event.key];
    // With Ctrl or Cmd these keys zoom the whole page.
    if ((!turn && nearer === undefined) || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    if (turn) view.current?.look(...turn);
    else view.current?.zoomBy(nearer);
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (opener instanceof HTMLElement || opener instanceof SVGElement) opener.focus();
        }}
        className={cn("max-h-[95dvh] overflow-y-auto sm:max-w-3xl", large && "h-dvh max-h-dvh content-start rounded-none max-sm:max-h-dvh max-sm:rounded-none sm:max-w-none sm:rounded-none")}
      >
        <DialogHeader>
          <DialogTitle className="pr-8">View from {seat.section}, row {seat.row}, seat {seat.number}</DialogTitle>
          <DialogDescription>{near ? "Drag to look around, scroll or pinch to zoom, or see a real photo taken near this seat." : "Drag to look around, scroll or pinch to zoom. Drawn from the hall's measurements; lights and decoration can look different on the day."}</DialogDescription>
        </DialogHeader>

        {near && !noPicture && (
          <ToggleGroup type="single" variant="outline" className="justify-start" aria-label="What to look at" value={wantsPhoto ? "photo" : "3d"} onValueChange={(value) => { if (value) setWantsPhoto(value === "photo"); }}>
            <ToggleGroupItem value="3d">3D view</ToggleGroupItem>
            <ToggleGroupItem value="photo">Real photo</ToggleGroupItem>
          </ToggleGroup>
        )}
        {photoShown && (
          <figure className="space-y-2">
            <img
              key={near.photo.id} src={resolveAssetUrl(near.photo.url)} alt={`The ${what}, photographed from ${near.photo.section}${near.photo.row ? `, row ${near.photo.row}` : ""}`}
              width={960} height={Math.round(960 / near.photo.aspect)} onError={() => setBroken([...broken, near.photo.id])}
              className="mx-auto max-h-[50dvh] w-auto max-w-full rounded-xl border bg-muted object-contain"
            />
            <figcaption className="text-sm text-muted-foreground">{near.words}</figcaption>
          </figure>
        )}
        {!noPicture && !photoShown && (
          <>
            <div
              role="group"
              aria-label={`View of the ${what}. Use the arrow keys to look around, plus and minus to zoom, and 0 to go back.`}
              tabIndex={0}
              onKeyDown={onKey}
              className={cn(
                "relative h-[45dvh] min-h-52 overflow-hidden rounded-xl border bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                large ? "h-[62dvh] sm:h-[70dvh]" : "sm:h-96 sm:max-h-[50dvh]",
              )}
            >
              <LoadBoundary fallback={null} onError={() => setNoPicture(true)}>
                <Suspense fallback={<Skeleton className="h-full w-full rounded-xl" />}>
                  <SeatView3D ref={view} hall={hall} seatId={shown} people={people} onLost={() => setNoPicture(true)} onZoom={setZoom} />
                </Suspense>
              </LoadBoundary>
              <p role="status" className="pointer-events-none absolute left-2 top-2 rounded-full bg-background/90 px-2.5 py-1 text-xs font-medium text-foreground">
                {zoom > 1.05 ? `${zoom.toFixed(1)}× closer than from your seat` : "As your eyes see it"}
              </p>
              <Button type="button" size="icon" variant="secondary" className="absolute right-2 top-2" aria-label={large ? "Smaller picture" : "Larger picture"} onClick={() => setLarge(!large)}>
                {large ? <Minimize2 className="h-4 w-4" aria-hidden="true" /> : <Maximize2 className="h-4 w-4" aria-hidden="true" />}
              </Button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1.5">
                {TURN_BUTTONS.map(({ key, label, Icon }) => (
                  <Button key={key} type="button" size="icon" variant="outline" aria-label={label} onClick={() => view.current?.look(...TURNS[key])}><Icon className="h-4 w-4" aria-hidden="true" /></Button>
                ))}
                <Button type="button" size="icon" variant="outline" aria-label="Zoom out" onClick={() => view.current?.zoomBy(1 / NEARER)}><ZoomOut className="h-4 w-4" aria-hidden="true" /></Button>
                <Button type="button" size="icon" variant="outline" aria-label="Zoom in" onClick={() => view.current?.zoomBy(NEARER)}><ZoomIn className="h-4 w-4" aria-hidden="true" /></Button>
                <Button type="button" variant="outline" onClick={() => view.current?.lookAtStage()}><LocateFixed className="mr-2 h-4 w-4" aria-hidden="true" />Face the {what}</Button>
              </div>
              <div className="flex items-center gap-2">
                <Switch id="seat-view-people" aria-labelledby="seat-view-people-label" checked={people} onCheckedChange={setPeople} />
                <Label id="seat-view-people-label" htmlFor="seat-view-people">People in the other seats</Label>
              </div>
            </div>
          </>
        )}
        {noPicture && !photoShown && <p className="text-sm text-muted-foreground">The 3D picture can't be shown on this device. This is the view in words:</p>}

        <div aria-live="polite" className="space-y-1 text-sm">
          {seat.limitedView && <p className="font-medium text-warning-ink">The organizer marked this seat as having a limited view.</p>}
          {describeSeatView(hall, place).map((line) => <p key={line}>{line}</p>)}
        </div>

        {choice && (chooseLabel
          ? <Button type="button" className="w-full sm:w-auto sm:justify-self-start" onClick={() => choice.onChoose(seat)}>{chooseLabel}</Button>
          : <p className="text-sm text-muted-foreground">{seat.state === "available" ? "This seat is not on sale right now." : "This seat is already taken."}</p>)}

        {seatIds.length > 1 && (
          <div className="flex items-center justify-between gap-3">
            <Button type="button" variant="outline" onClick={() => setIndex((index + seatIds.length - 1) % seatIds.length)}><ChevronLeft className="mr-1 h-4 w-4" aria-hidden="true" />Previous seat</Button>
            <span className="text-sm text-muted-foreground">{index + 1} of {seatIds.length}</span>
            <Button type="button" variant="outline" onClick={() => setIndex((index + 1) % seatIds.length)}>Next seat<ChevronRight className="ml-1 h-4 w-4" aria-hidden="true" /></Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
