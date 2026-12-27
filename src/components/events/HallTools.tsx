import { useRef, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ImagePlus, Move, RotateCcw, RotateCw, ScanSearch, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useRemoveSeatingPlan, useSaveHall, useShiftSection, useUploadSeatingPlan, type SaveHallInput, type ShiftSectionInput } from "@/hooks/useEventSeats";
import { ApiError } from "@/lib/apiClient";
import { prepareSeatingPlan, SeatingPlanError } from "@/lib/seatingPlanFile";
import { mapBounds, obstacleNames, type HallObstacle, type PlacedSeat, type SeatLayout, type SectionBox, type SectionHeight } from "@/lib/seatMap";
import { heightOf } from "@/lib/seatView";

const errorText = (err: unknown) => (err instanceof ApiError || err instanceof SeatingPlanError ? err.message : "We couldn't save that. Please try again.");

/** The hall's own seating plan: a picture under the seats that only the organizer's team sees. */
export function SeatingPlanTools({ eventId, layout, placed, moving, onMoving, onRead }: {
  eventId: string;
  layout: SeatLayout;
  /** The seats already on the map; the first plan is laid over them. */
  placed: PlacedSeat[];
  /** Dragging on the map moves the plan. */
  moving: boolean;
  onMoving: (moving: boolean) => void;
  /** Finds the seats on a plan: on the file given, or on one still to be chosen. */
  onRead: (file: File | null) => void;
}) {
  const upload = useUploadSeatingPlan(eventId);
  const remove = useRemoveSeatingPlan(eventId);
  const save = useSaveHall(eventId);
  const confirm = useConfirm();
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  /** The file behind the picture, while this page is open: a PDF still has its numbers, its picture does not. */
  const [source, setSource] = useState<File | null>(null);
  const busy = reading || upload.isPending || remove.isPending;
  const plan = layout.plan;

  const choose = async (file: File) => {
    setReading(true);
    try {
      const prepared = await prepareSeatingPlan(file);
      await upload.mutateAsync(prepared);
      setSource(file);
      if (!plan && placed.length > 0) {
        const hall = mapBounds(placed, { ...layout, plan: null });
        const width = Math.min(10000, Math.max(hall.maxX - hall.minX, (hall.maxY - hall.minY) * prepared.aspect));
        await save.mutateAsync({ plan: { width, x: (hall.minX + hall.maxX - width) / 2, y: (hall.minY + hall.maxY - width / prepared.aspect) / 2 } });
      }
      toast.success(prepared.pageCount > 1 ? `Page 1 of ${prepared.pageCount} is now under your seats.` : "The plan is now under your seats.");
    } catch (err) { toast.error(errorText(err)); }
    setReading(false);
  };

  const takeAway = async () => {
    if (!(await confirm({ title: "Remove the seating plan?", description: "Only the picture goes. Every seat stays where it is.", confirmLabel: "Remove plan" }))) return;
    try { await remove.mutateAsync(); setSource(null); onMoving(false); toast.success("Plan removed."); }
    catch (err) { toast.error(errorText(err)); }
  };

  return (
    <div className="space-y-2 rounded-md border p-3">
      <p className="text-sm font-medium">Seating plan of the hall</p>
      <p className="text-sm text-muted-foreground">
        {plan
          ? "Place your sections on top of the plan. Only your team sees it, buyers don't."
          : "Have the hall's seating plan (PDF, PNG, JPG or WebP)? We can find its rows and seats for you, or you can put it under the map and place your seats on it yourself. Only your team sees it."}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={busy} onClick={() => onRead(source)}><ScanSearch className="mr-2 h-4 w-4" aria-hidden="true" />{source ? "Read the seats from this plan" : "Read the seats from a plan"}</Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
          <ImagePlus className="mr-2 h-4 w-4" aria-hidden="true" />{busy ? "Working..." : plan ? "Replace plan" : "Upload seating plan"}
        </Button>
        <input
          ref={input} type="file" className="hidden" aria-label="Seating plan file" accept="image/png,image/jpeg,image/webp,application/pdf,.pdf"
          onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void choose(file); }}
        />
        {plan && (
          <>
            <Button type="button" size="sm" variant={moving ? "default" : "outline"} aria-pressed={moving} onClick={() => onMoving(!moving)}><Move className="mr-2 h-4 w-4" aria-hidden="true" />{moving ? "Done moving the plan" : "Drag the plan"}</Button>
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void takeAway()}><Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />Remove plan</Button>
          </>
        )}
      </div>
    </div>
  );
}

/** One press of an arrow, in map units; a seat is about 28 wide. */
const NUDGE = 10;
const SIZE_STEP = 1.05;
const TURN_STEP = 5;

/** Exact steps for what can also be dragged, and for turning and resizing. Works with a keyboard alone. */
export function PlaceTools({ eventId, layout, sections, typeName }: { eventId: string; layout: SeatLayout; sections: SectionBox[]; typeName: (id: string) => string }) {
  const save = useSaveHall(eventId);
  const shift = useShiftSection(eventId);
  const [target, setTarget] = useState("stage");
  const busy = save.isPending || shift.isPending;
  const section = sections.find((candidate) => candidate.key === target);
  const plan = target === "plan" ? layout.plan : null;
  const thing = layout.obstacles.find((candidate) => candidate.id === target);
  const names = obstacleNames(layout.obstacles);
  const what = section ? "section" : plan ? "plan" : thing ? thing.kind : "stage";

  // The buttons stay enabled while saving, so the keyboard keeps its place; a press in between is left out.
  const run = async (work: () => Promise<unknown>) => {
    if (busy) return;
    try { await work(); } catch (err) { toast.error(errorText(err)); }
  };
  const saveHall = (changes: SaveHallInput) => run(() => save.mutateAsync(changes));
  const shiftSection = (step: Omit<ShiftSectionInput, "section" | "ticketTypeId">) =>
    run(() => shift.mutateAsync({ section: section!.section, ticketTypeId: section!.ticketTypeId, ...step }));

  const changeThing = (changes: Partial<HallObstacle>) =>
    saveHall({ obstacles: layout.obstacles.map((other) => (other.id === target ? { ...other, ...changes } : other)) });
  const resizeThing = (side: "width" | "depth", factor: number) => changeThing({ [side]: Math.min(3000, Math.max(4, Math.round(thing![side] * factor * 10) / 10)) });
  // Turned right round once it is back where it began.
  const turnThing = (by: number) => changeThing({ turn: Math.round((thing!.turn + by) * 10) / 10 % 360 });

  const move = (dx: number, dy: number) => {
    if (section) return shiftSection({ dx, dy });
    if (plan) return saveHall({ plan: { x: plan.x + dx, y: plan.y + dy } });
    if (thing) return changeThing({ x: thing.x + dx, y: thing.y + dy });
    return saveHall({ stageX: layout.stageX + dx, stageY: layout.stageY + dy });
  };
  const resize = (factor: number) => {
    if (section) return shiftSection({ scale: factor });
    if (plan) {
      const width = Math.min(10000, Math.max(100, plan.width * factor));
      // Around its middle, like a section.
      return saveHall({ plan: { width, x: plan.x + (plan.width - width) / 2, y: plan.y + (plan.width - width) / plan.aspect / 2 } });
    }
  };
  const reshapeStage = (side: "stageWidth" | "stageHeight", by: number) => {
    const limits = side === "stageWidth" ? [40, 3000] : [20, 1000];
    const value = Math.min(limits[1], Math.max(limits[0], layout[side] + by));
    const at = side === "stageWidth" ? "stageX" : "stageY";
    return saveHall({ [side]: value, [at]: layout[at] + (layout[side] - value) / 2 });
  };

  const arrows = [
    { label: "left", Icon: ArrowLeft, dx: -NUDGE, dy: 0 },
    { label: "right", Icon: ArrowRight, dx: NUDGE, dy: 0 },
    { label: "up", Icon: ArrowUp, dx: 0, dy: -NUDGE },
    { label: "down", Icon: ArrowDown, dx: 0, dy: NUDGE },
  ];
  const button = (label: string, onClick: () => void) => <Button key={label} type="button" size="sm" variant="outline" onClick={onClick}>{label}</Button>;

  return (
    <div className="space-y-3 rounded-md border p-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid gap-1">
          <Label htmlFor="hall-target" className="text-sm font-medium">Move, turn or resize</Label>
          <select id="hall-target" value={section || plan || thing ? target : "stage"} onChange={(event) => setTarget(event.target.value)} className="h-10 max-w-full rounded-md border border-input bg-background px-3 text-sm">
            <option value="stage">{layout.stageLabel}</option>
            {layout.plan && <option value="plan">Seating plan</option>}
            {sections.map((item) => <option key={item.key} value={item.key}>{item.section} ({typeName(item.ticketTypeId)})</option>)}
            {layout.obstacles.map((item) => <option key={item.id} value={item.id}>{names.get(item.id)}</option>)}
          </select>
        </div>
        <div className="flex gap-1.5">
          {arrows.map(({ label, Icon, dx, dy }) => <Button key={label} type="button" size="icon" variant="outline" aria-label={`Move the ${what} ${label}`} onClick={() => void move(dx, dy)}><Icon className="h-4 w-4" aria-hidden="true" /></Button>)}
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {(section || thing) && (
          <>
            <Button type="button" size="sm" variant="outline" onClick={() => void (thing ? turnThing(-TURN_STEP) : shiftSection({ rotate: -TURN_STEP }))}><RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" />Turn left</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => void (thing ? turnThing(TURN_STEP) : shiftSection({ rotate: TURN_STEP }))}><RotateCw className="mr-2 h-4 w-4" aria-hidden="true" />Turn right</Button>
          </>
        )}
        {(section || plan) && (
          <>
            {button("Smaller", () => void resize(1 / SIZE_STEP))}
            {button("Larger", () => void resize(SIZE_STEP))}
          </>
        )}
        {plan && (
          <>
            {button("Fainter", () => void saveHall({ plan: { opacity: Math.max(5, plan.opacity - 10) } }))}
            {button("Stronger", () => void saveHall({ plan: { opacity: Math.min(100, plan.opacity + 10) } }))}
          </>
        )}
        {thing && (
          <>
            {button("Shorter", () => void resizeThing("width", 1 / 1.2))}
            {button("Longer", () => void resizeThing("width", 1.2))}
            {button("Thinner", () => void resizeThing("depth", 1 / 1.2))}
            {button("Thicker", () => void resizeThing("depth", 1.2))}
          </>
        )}
        {!section && !plan && !thing && (
          <>
            {button("Narrower", () => void reshapeStage("stageWidth", -20))}
            {button("Wider", () => void reshapeStage("stageWidth", 20))}
            {button("Less deep", () => void reshapeStage("stageHeight", -10))}
            {button("Deeper", () => void reshapeStage("stageHeight", 10))}
          </>
        )}
      </div>
      <p className="text-xs text-muted-foreground" role="status">{busy ? "Saving..." : "Only the drawing changes. Seat numbers, prices and tickets stay as they are."}</p>
    </div>
  );
}

type HeightText = { floor: string; step: string };

/** Heights of the hall, and the switch that shows visitors the view from their seat. */
export function SeatViewSettings({ eventId, layout, sectionNames }: { eventId: string; layout: SeatLayout; sectionNames: string[] }) {
  const save = useSaveHall(eventId);
  const [elevation, setElevation] = useState<string | null>(null);
  const [width, setWidth] = useState<string | null>(null);
  const [heights, setHeights] = useState<Record<string, HeightText>>({});
  const [problem, setProblem] = useState("");
  const edited = elevation !== null || width !== null || Object.keys(heights).length > 0;

  const textOf = (section: string): HeightText => {
    const own = Object.prototype.hasOwnProperty.call(heights, section) ? heights[section] : null;
    const saved = heightOf(layout, section);
    return own ?? { floor: String(saved.floor), step: String(saved.step) };
  };

  /** What the fields say, or null after telling what is wrong. */
  const read = (): SaveHallInput | null => {
    const number = (text: string, min: number, max: number, what: string) => {
      const value = text.trim() === "" ? NaN : Number(text);
      if (!Number.isFinite(value) || value < min || value > max) throw new Error(`${what} must be a number from ${min} to ${max}.`);
      return value;
    };
    try {
      const widthText = width ?? (layout.stageWidthMetres === null ? "" : String(layout.stageWidthMetres));
      const sectionHeights: Record<string, SectionHeight> = {};
      for (const section of sectionNames) {
        const text = textOf(section);
        sectionHeights[section] = { floor: number(text.floor, 0, 40, `${section}: height of the first row`), step: number(text.step, 0, 1, `${section}: step up per row`) };
      }
      const changes = {
        stageElevation: number(elevation ?? String(layout.stageElevation), 0, 5, "Stage height"),
        stageWidthMetres: widthText.trim() === "" ? null : number(widthText, 2, 100, "Stage width"),
        sectionHeights,
      };
      setProblem("");
      return changes;
    } catch (err) {
      setProblem((err as Error).message);
      return null;
    }
  };

  const store = async (more: SaveHallInput, message: string) => {
    const changes = read();
    if (!changes) return;
    try {
      await save.mutateAsync({ ...changes, ...more });
      setElevation(null); setWidth(null); setHeights({});
      toast.success(message);
    } catch (err) { toast.error(errorText(err)); }
  };

  return (
    <div className="space-y-4 rounded-md border p-3">
      <div className="space-y-1">
        <p className="text-sm font-medium">View from the seat</p>
        <p className="text-sm text-muted-foreground">Buyers can look at the stage from their seat before they pay. Check these heights, look from a few seats with "See the view" above the map, then switch it on.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid content-start gap-1">
          <Label htmlFor="stage-elevation" className="text-sm">Stage height above the floor (metres)</Label>
          <Input id="stage-elevation" inputMode="decimal" value={elevation ?? String(layout.stageElevation)} onChange={(event) => setElevation(event.target.value)} />
        </div>
        <div className="grid content-start gap-1">
          <Label htmlFor="stage-metres" className="text-sm">Stage width (metres), if you know it</Label>
          <Input id="stage-metres" inputMode="decimal" placeholder="For example 12" aria-describedby="stage-metres-help" value={width ?? (layout.stageWidthMetres === null ? "" : String(layout.stageWidthMetres))} onChange={(event) => setWidth(event.target.value)} />
          <p id="stage-metres-help" className="text-xs text-muted-foreground">The longer side of the stage on the map. With it, buyers also see how many metres they sit from the stage.</p>
        </div>
      </div>
      {sectionNames.map((section, index) => (
        <fieldset key={section} className="grid gap-3 sm:grid-cols-2">
          <legend className="mb-1 text-sm font-medium">{section}</legend>
          <div className="grid gap-1">
            <Label htmlFor={`floor-${index}`} className="text-sm">Height of the first row (metres)</Label>
            <Input id={`floor-${index}`} inputMode="decimal" value={textOf(section).floor} onChange={(event) => setHeights({ ...heights, [section]: { ...textOf(section), floor: event.target.value } })} />
          </div>
          <div className="grid gap-1">
            <Label htmlFor={`step-${index}`} className="text-sm">Step up for each row (metres)</Label>
            <Input id={`step-${index}`} inputMode="decimal" value={textOf(section).step} onChange={(event) => setHeights({ ...heights, [section]: { ...textOf(section), step: event.target.value } })} />
          </div>
        </fieldset>
      ))}
      {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
      <div className="flex flex-wrap items-center gap-4">
        <Button type="button" size="sm" disabled={!edited || save.isPending} onClick={() => void store({}, "Heights saved.")}>{save.isPending ? "Saving..." : "Save heights"}</Button>
        <div className="flex items-center gap-2">
          {/* Switching it on also saves the heights shown, so buyers see what the organizer checked. */}
          <Switch id="seat-view-on" aria-labelledby="seat-view-on-label" checked={layout.seatViewEnabled} disabled={save.isPending}
            onCheckedChange={(on) => void (on ? store({ seatViewEnabled: true }, "Buyers can now see the view from their seat.") : save.mutateAsync({ seatViewEnabled: false }).then(() => toast.success("The view is hidden from buyers."), (err) => toast.error(errorText(err))))} />
          <Label id="seat-view-on-label" htmlFor="seat-view-on">Show buyers the view from their seat</Label>
        </div>
      </div>
    </div>
  );
}
