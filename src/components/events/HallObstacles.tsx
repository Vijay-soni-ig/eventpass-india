import { useMemo, useState } from "react";
import { Fence, RectangleHorizontal, Square, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLimitedView, useSaveHall } from "@/hooks/useEventSeats";
import { ApiError } from "@/lib/apiClient";
import { obstacleNames, type HallObstacle, type PlacedSeat, type SeatLayout } from "@/lib/seatMap";
import { buildSeatHall, hiddenFrom, isLimited, newObstacle, railBefore } from "@/lib/seatView";

/** As the server allows. */
const MOST = 60;
const SEATS_PER_CALL = 500;
const HEIGHTS = { bottom: { min: 0, max: 40 }, height: { min: 0.1, max: 30 } };

const errorText = (err: unknown) => (err instanceof ApiError ? err.message : "We couldn't save that. Please try again.");

/** Pillars, rails and walls that stand between seats and the stage, and which seats they spoil. */
export function HallObstacles({ eventId, layout, placed, sectionNames }: { eventId: string; layout: SeatLayout; placed: PlacedSeat[]; sectionNames: string[] }) {
  const save = useSaveHall(eventId);
  const limit = useLimitedView(eventId);
  const [railSection, setRailSection] = useState("");
  const { obstacles } = layout;
  const names = obstacleNames(obstacles);
  const hall = useMemo(() => buildSeatHall(placed, layout), [placed, layout]);
  const busy = save.isPending || limit.isPending;

  /** Seats that lose sight of the stage and are not marked yet. */
  const unmarked = useMemo(() => {
    if (!hall || hall.things.length === 0) return [];
    const hidden = new Set(hall.seats.filter((seat) => isLimited(hiddenFrom(hall, seat))).map((seat) => seat.id));
    return placed.filter((seat) => hidden.has(seat.id) && !seat.limitedView);
  }, [hall, placed]);
  const rows = [...new Set(unmarked.map((seat) => `${seat.section} row ${seat.row}`))];

  if (!hall) return null;

  const store = async (next: HallObstacle[], message: string) => {
    if (next.length > MOST) { toast.error(`A hall can have at most ${MOST} pillars, rails and walls.`); return; }
    try { await save.mutateAsync({ obstacles: next }); toast.success(message); }
    catch (err) { toast.error(errorText(err)); }
  };
  const add = (kind: "pillar" | "wall") => store([...obstacles, newObstacle(crypto.randomUUID(), kind, hall, layout)], `${kind === "pillar" ? "Pillar" : "Wall"} added. Drag it to its place on the map.`);
  const chosenSection = sectionNames.includes(railSection) ? railSection : sectionNames[0];
  const addRail = () => store([...obstacles, ...railBefore(chosenSection, hall, layout, () => crypto.randomUUID())], `Rail added in front of ${chosenSection}.`);

  const markAll = async () => {
    const byType = new Map<string, string[]>();
    for (const seat of unmarked) byType.set(seat.ticketTypeId, [...(byType.get(seat.ticketTypeId) ?? []), seat.id]);
    try {
      for (const [ticketTypeId, ids] of byType) {
        for (let i = 0; i < ids.length; i += SEATS_PER_CALL) await limit.mutateAsync({ ticketTypeId, seatIds: ids.slice(i, i + SEATS_PER_CALL), limitedView: true });
      }
      toast.success("Marked. Buyers are told before they choose these seats.");
    } catch (err) { toast.error(errorText(err)); }
  };

  return (
    <div className="space-y-3 rounded-md border p-3">
      <div className="space-y-1">
        <p className="text-sm font-medium">Pillars, rails and walls</p>
        <p className="text-sm text-muted-foreground">Add what stands between seats and the stage. Buyers see it in the view from their seat, and we tell you which seats it spoils.</p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void add("pillar")}><Square className="mr-2 h-4 w-4" aria-hidden="true" />Add a pillar</Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void add("wall")}><RectangleHorizontal className="mr-2 h-4 w-4" aria-hidden="true" />Add a wall</Button>
        <div className="flex flex-wrap items-end gap-2">
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void addRail()}><Fence className="mr-2 h-4 w-4" aria-hidden="true" />Add a rail{sectionNames.length > 1 ? "" : ` in front of ${chosenSection}`}</Button>
          {sectionNames.length > 1 && (
            <div className="flex items-center gap-2">
              <Label htmlFor="rail-section" className="text-sm">in front of</Label>
              <select id="rail-section" value={chosenSection} onChange={(event) => setRailSection(event.target.value)} className="h-9 max-w-48 rounded-md border border-input bg-background px-3 text-sm">
                {sectionNames.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </div>
          )}
        </div>
      </div>

      {obstacles.length > 0 && (
        <>
          <p className="text-sm text-muted-foreground">Drag them on the map, or choose them under "Move, turn or resize".</p>
          <ul className="space-y-2">
            {obstacles.map((thing) => (
              <ObstacleRow
                key={thing.id} thing={thing} name={names.get(thing.id)!} busy={busy}
                onSave={(changes) => void store(obstacles.map((other) => (other.id === thing.id ? { ...other, ...changes } : other)), "Heights saved.")}
                onRemove={() => void store(obstacles.filter((other) => other.id !== thing.id), `${names.get(thing.id)} removed.`)}
              />
            ))}
          </ul>
          {obstacles.length > 3 && <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void store([], "All pillars, rails and walls removed.")}>Remove all of them</Button>}
          <div className="rounded-md bg-muted/50 p-3 text-sm" role="status">
            {unmarked.length === 0
              ? "Every seat that loses sight of the stage is marked as a limited view."
              : (
                <div className="space-y-2">
                  <p>{unmarked.length === 1 ? "1 seat does" : `${unmarked.length} seats do`} not see the middle or a good part of the stage: {rows.slice(0, 6).join(", ")}{rows.length > 6 ? ` and ${rows.length - 6} more rows` : ""}.</p>
                  <Button type="button" size="sm" disabled={busy} onClick={() => void markAll()}>Mark {unmarked.length === 1 ? "it" : "them"} as a limited view</Button>
                </div>
              )}
          </div>
        </>
      )}
    </div>
  );
}

function ObstacleRow({ thing, name, busy, onSave, onRemove }: { thing: HallObstacle; name: string; busy: boolean; onSave: (changes: Pick<HallObstacle, "bottom" | "height">) => void; onRemove: () => void }) {
  const [bottom, setBottom] = useState<string | null>(null);
  const [height, setHeight] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const shown = (value: number) => String(Math.round(value * 100) / 100);

  const save = () => {
    const next = { bottom: Number(bottom ?? thing.bottom), height: Number(height ?? thing.height) };
    for (const side of ["bottom", "height"] as const) {
      const { min, max } = HEIGHTS[side];
      const empty = (side === "bottom" ? bottom : height)?.trim() === "";
      if (empty || !Number.isFinite(next[side]) || next[side] < min || next[side] > max) {
        setProblem(`${side === "bottom" ? "Starts at" : "Height"} must be a number from ${min} to ${max}.`);
        return;
      }
    }
    setProblem(""); setBottom(null); setHeight(null);
    onSave(next);
  };

  return (
    <li className="space-y-1">
      <div className="flex flex-wrap items-end gap-2">
        <span className="w-20 pb-2 text-sm font-medium">{name}</span>
        <div className="grid gap-1">
          <Label htmlFor={`${thing.id}-bottom`} className="text-xs text-muted-foreground">Starts at (metres)</Label>
          <Input id={`${thing.id}-bottom`} className="h-9 w-28" inputMode="decimal" aria-label={`${name}: starts at, metres above the hall floor`} value={bottom ?? shown(thing.bottom)} onChange={(event) => setBottom(event.target.value)} />
        </div>
        <div className="grid gap-1">
          <Label htmlFor={`${thing.id}-height`} className="text-xs text-muted-foreground">Height (metres)</Label>
          <Input id={`${thing.id}-height`} className="h-9 w-28" inputMode="decimal" aria-label={`${name}: height in metres`} value={height ?? shown(thing.height)} onChange={(event) => setHeight(event.target.value)} />
        </div>
        {(bottom !== null || height !== null) && <Button type="button" size="sm" disabled={busy} onClick={save}>Save</Button>}
        <Button type="button" size="icon" variant="ghost" className="h-9 w-9" aria-label={`Remove ${name}`} disabled={busy} onClick={onRemove}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button>
      </div>
      {problem && <p role="alert" className="text-sm text-destructive-ink">{problem}</p>}
    </li>
  );
}
