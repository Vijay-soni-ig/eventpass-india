import { lazy, Suspense, useMemo, useState } from "react";
import { Armchair } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { PlaceTools, SeatingPlanTools, SeatViewSettings } from "@/components/events/HallTools";
import { HallObstacles } from "@/components/events/HallObstacles";
import { SaveHallButton, UseSavedHall } from "@/components/events/SavedHalls";
import { SeatRules } from "@/components/events/SeatRules";
import { SeatPhotos } from "@/components/events/SeatPhotos";
import SeatCanvas from "@/components/events/SeatCanvas";
import { LoadBoundary } from "@/components/LoadBoundary";
import { useAuth } from "@/hooks/useAuth";
import { ApiError } from "@/lib/apiClient";
import { hasOrganizerPermission } from "@/lib/permissions";
import {
  useBlockSeats, useGenerateSeats, useLimitedView, useMoveTicketSeat, useOrganizerSeatMap, useRemoveSeats, useSaveHall, useShiftSection,
} from "@/hooks/useEventSeats";
import { parseRowSpecs, placeSeats, sectionBoxes, type PlacedSeat } from "@/lib/seatMap";
import { seatTiers } from "@/lib/seatTiers";
import type { OrganizerEventTicket } from "@/hooks/useEventTickets";

const SeatViewDialog = lazy(() => import("@/components/events/SeatViewDialog"));
const ReadPlanDialog = lazy(() => import("@/components/events/ReadPlanDialog"));

/** What a click on a seat does. */
type SeatTool = "sale" | "limited" | "view";
/** The dot in the corner of a seat, as the map draws it, so it isn't taken for a ticket colour. */
const SeatDot = ({ className }: { className: string }) => (
  <span className="flex h-3.5 w-3.5 items-center justify-center rounded-sm border border-foreground/40" aria-hidden="true"><span className={`h-1.5 w-1.5 rounded-full ${className}`} /></span>
);
const TOOL_HELP: Record<SeatTool, string> = {
  sale: "A free seat goes off sale (a broken seat, the sound desk); click again to put it back. A sold seat shows who has it.",
  limited: "For a seat behind a pillar or a rail. Buyers are told before they choose it; click again to take the mark off.",
  view: "Look at the stage from any seat, as buyers will.",
};

const errorText = (err: unknown) => (err instanceof ApiError ? err.message : "We couldn't save that. Please try again.");

const num = (value: string, fallback: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && value.trim() !== "" ? parsed : fallback;
};

/**
 * For a theatre or auditorium: draw the hall. Add sections of rows to a ticket type (each type is its own price band),
 * drag whole sections and the stage where they belong, take broken seats off sale, and move a buyer to another seat.
 * Visitors then pick seats on this same map when they buy. Seats can be added at any time; existing seats never change.
 */
export default function SeatLayoutCard({ eventId, tickets }: { eventId: string; tickets: OrganizerEventTicket[] }) {
  const { user } = useAuth();
  const active = tickets.filter((ticket) => ticket.status !== "ARCHIVED");
  const { data, isLoading, isError } = useOrganizerSeatMap(eventId, active.length > 0);
  const generate = useGenerateSeats(eventId);
  const block = useBlockSeats(eventId);
  const remove = useRemoveSeats(eventId);
  const move = useMoveTicketSeat(eventId);
  const shift = useShiftSection(eventId);
  const saveHall = useSaveHall(eventId);
  const limitView = useLimitedView(eventId);

  const [ticketTypeId, setTicketTypeId] = useState("");
  const [section, setSection] = useState("Stalls");
  const [rowsText, setRowsText] = useState("A:10, B:10, C:10");
  const [accessible, setAccessible] = useState("1");
  const [companions, setCompanions] = useState(false);
  const [seatGap, setSeatGap] = useState("36");
  const [rowGap, setRowGap] = useState("44");
  const [curve, setCurve] = useState("0");
  const [aisleText, setAisleText] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [movingTicketId, setMovingTicketId] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [stageLabel, setStageLabel] = useState<string | null>(null);
  const [tool, setTool] = useState<SeatTool>("sale");
  const [viewFrom, setViewFrom] = useState<string | null>(null);
  const [movingPlan, setMovingPlan] = useState(false);
  /** Set while a plan is being read; the file is null until one is chosen. */
  const [readFrom, setReadFrom] = useState<{ file: File | null } | null>(null);
  /** Goes up when a plan was read, so that the map shows the whole new hall. */
  const [mapRound, setMapRound] = useState(0);

  const seats = data?.seats;
  const layout = data?.layout;
  const placed = useMemo(() => (seats && layout ? placeSeats(seats, layout) : []), [seats, layout]);
  const boxes = useMemo(() => sectionBoxes(placed), [placed]);
  const sectionNames = useMemo(() => [...new Set(placed.map((seat) => seat.section))], [placed]);
  /** Seats from before the hall map have no place, so nothing can be said about their view. */
  const allPlaced = (seats ?? []).every((seat) => seat.x != null && seat.y != null);
  const holderBySeat = useMemo(() => new Map((data?.holders ?? []).map((holder) => [holder.seatId, holder])), [data?.holders]);
  const tiers = useMemo(() => seatTiers(active), [active]);

  if (active.length === 0) return null;
  const chosenType = ticketTypeId || active[0].id;
  const total = placed.length;
  const open = placed.filter((seat) => seat.state === "available").length;
  const sold = placed.filter((seat) => seat.state === "taken").length;
  const off = total - open - sold;
  const selected = placed.find((seat) => seat.id === selectedId) ?? null;
  const selectedHolder = selected ? holderBySeat.get(selected.id) : undefined;
  const typeName = (id: string) => active.find((ticket) => ticket.id === id)?.name ?? "Ticket";
  const busy = block.isPending || move.isPending || shift.isPending || saveHall.isPending || limitView.isPending;

  const create = async () => {
    const parsed = parseRowSpecs(rowsText);
    if (parsed.error) { toast.error(parsed.error); return; }
    if (!section.trim()) { toast.error("Name the section, for example Stalls or Balcony."); return; }
    const aisleAfter = aisleText.split(",").map((part) => Number(part.trim())).filter((value) => Number.isInteger(value) && value > 0);
    try {
      const result = await generate.mutateAsync({
        ticketTypeId: chosenType,
        section: section.trim(),
        rows: parsed.rows,
        accessibleSeatsPerRow: Number(accessible) || 0,
        ...(companions ? { companionSeats: true } : {}),
        layout: { seatGap: num(seatGap, 36), rowGap: num(rowGap, 44), curve: num(curve, 0), aisleAfter },
      });
      toast.success(`${result.created} seats added. Capacity is now ${result.capacity}.`);
    } catch (err) { toast.error(errorText(err)); }
  };

  const onSeatClick = async (seat: PlacedSeat) => {
    if (movingTicketId) {
      const holder = (data?.holders ?? []).find((candidate) => candidate.ticketId === movingTicketId);
      const from = holder ? placed.find((candidate) => candidate.id === holder.seatId) : undefined;
      if (!from || seat.ticketTypeId !== from.ticketTypeId) { toast.error("Pick a free seat of the same ticket type."); return; }
      if (seat.state !== "available") { toast.error("That seat is not free."); return; }
      try {
        const result = await move.mutateAsync({ ticketTypeId: seat.ticketTypeId, ticketId: movingTicketId, seatId: seat.id });
        toast.success(`Moved to ${result.seatLabel}. The buyer has been told.`);
        setMovingTicketId(null); setSelectedId(null);
      } catch (err) { toast.error(errorText(err)); }
      return;
    }
    if (tool === "view") { setViewFrom(seat.id); return; }
    if (tool === "limited") {
      try { await limitView.mutateAsync({ ticketTypeId: seat.ticketTypeId, seatIds: [seat.id], limitedView: !seat.limitedView }); }
      catch (err) { toast.error(errorText(err)); }
      return;
    }
    if (seat.state === "taken") { setSelectedId(seat.id); return; }
    setSelectedId(seat.id);
    try { await block.mutateAsync({ ticketTypeId: seat.ticketTypeId, seatIds: [seat.id], blocked: seat.state !== "blocked" }); }
    catch (err) { toast.error(errorText(err)); }
  };

  const onSectionMoved = async (sectionName: string, typeId: string, dx: number, dy: number) => {
    try {
      const result = await shift.mutateAsync({ ticketTypeId: typeId, section: sectionName, dx, dy });
      if (result.moved === 0) toast.info("This older section has no saved place on the map. Add a new section to place it.");
    } catch (err) { toast.error(errorText(err)); }
  };

  const onStageMoved = async (x: number, y: number) => {
    try { await saveHall.mutateAsync({ stageX: x, stageY: y }); }
    catch (err) { toast.error(errorText(err)); }
  };

  const onObstacleMoved = async (id: string, x: number, y: number) => {
    try { await saveHall.mutateAsync({ obstacles: layout!.obstacles.map((thing) => (thing.id === id ? { ...thing, x, y } : thing)) }); }
    catch (err) { toast.error(errorText(err)); }
  };

  const onPlanMoved = async (x: number, y: number) => {
    try { await saveHall.mutateAsync({ plan: { x, y } }); }
    catch (err) { toast.error(errorText(err)); }
  };

  const renameStage = async () => {
    if (!layout || stageLabel === null) return;
    const label = stageLabel.trim();
    if (!label) { toast.error("Give the stage a name, for example Stage or Screen."); return; }
    try { await saveHall.mutateAsync({ stageLabel: label }); toast.success("Stage saved."); setStageLabel(null); }
    catch (err) { toast.error(errorText(err)); }
  };

  const removeType = async (id: string) => {
    try { await remove.mutateAsync(id); toast.success("Seats removed."); }
    catch (err) { toast.error(errorText(err)); }
    setConfirmRemove(null);
  };

  const addForm = (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_2fr_6rem] sm:items-end">
        <div className="grid gap-1">
          <Label htmlFor="seat-type" className="text-xs text-muted-foreground">Ticket type (price band)</Label>
          <select id="seat-type" value={chosenType} onChange={(e) => setTicketTypeId(e.target.value)} className="h-10 rounded-md border border-input bg-background px-3 text-sm">
            {active.map((ticket) => <option key={ticket.id} value={ticket.id}>{ticket.name}</option>)}
          </select>
        </div>
        <div className="grid gap-1"><Label htmlFor="seat-section" className="text-xs text-muted-foreground">Section</Label><Input id="seat-section" value={section} onChange={(e) => setSection(e.target.value)} maxLength={40} /></div>
        <div className="grid gap-1"><Label htmlFor="seat-rows" className="text-xs text-muted-foreground">Rows and seats (row:seats, comma separated)</Label><Input id="seat-rows" value={rowsText} onChange={(e) => setRowsText(e.target.value)} placeholder="A:10, B:10, C:12" /></div>
        <div className="grid gap-1"><Label htmlFor="seat-acc" className="text-xs text-muted-foreground">Accessible per row</Label><Input id="seat-acc" type="number" min={0} max={10} value={accessible} onChange={(e) => setAccessible(e.target.value)} /></div>
      </div>
      <div className="flex items-start gap-2">
        <input id="seat-companions" type="checkbox" className="mt-1 h-4 w-4" checked={companions} onChange={(e) => setCompanions(e.target.checked)} />
        <Label htmlFor="seat-companions" className="text-sm font-normal">Keep a companion seat beside each wheelchair seat. Each row then starts with pairs (wheelchair seat, companion), and a companion seat is only sold with its wheelchair seat.</Label>
      </div>
      <details className="rounded-md border p-3">
        <summary className="cursor-pointer text-sm font-medium">Shape of the section (optional)</summary>
        <div className="grid gap-3 pt-3 sm:grid-cols-4">
          <div className="grid gap-1"><Label htmlFor="seat-gap" className="text-xs text-muted-foreground">Space between seats</Label><Input id="seat-gap" type="number" min={24} max={80} value={seatGap} onChange={(e) => setSeatGap(e.target.value)} /></div>
          <div className="grid gap-1"><Label htmlFor="seat-rowgap" className="text-xs text-muted-foreground">Space between rows</Label><Input id="seat-rowgap" type="number" min={28} max={120} value={rowGap} onChange={(e) => setRowGap(e.target.value)} /></div>
          <div className="grid gap-1"><Label htmlFor="seat-curve" className="text-xs text-muted-foreground">Curve toward the stage (0 = straight)</Label><Input id="seat-curve" type="number" min={0} max={240} value={curve} onChange={(e) => setCurve(e.target.value)} /></div>
          <div className="grid gap-1"><Label htmlFor="seat-aisle" className="text-xs text-muted-foreground">Aisle after seat (for example 5, 15)</Label><Input id="seat-aisle" value={aisleText} onChange={(e) => setAisleText(e.target.value)} placeholder="none" /></div>
        </div>
      </details>
      <Button size="sm" onClick={create} disabled={generate.isPending}>{generate.isPending ? "Adding..." : "Add seats"}</Button>
    </div>
  );

  return (
    <section className="rounded-xl border border-border bg-card p-5 space-y-4" aria-labelledby="seat-layout-title">
      <div>
        <h2 id="seat-layout-title" className="flex items-center gap-2 font-semibold"><Armchair className="h-4 w-4" aria-hidden="true" />Seat map</h2>
        <p className="text-sm text-muted-foreground">Selling by seat? Draw your hall here and visitors pick seats on this same map. Each ticket type is its own price band, such as Stalls and Balcony. You can add sections at any time; seats that exist are never renumbered. A ticket type that already sold without seats can't become seated; create a new one for that.</p>
      </div>

      {isLoading && <p className="text-sm text-muted-foreground">Loading seats...</p>}
      {isError && <p className="text-sm text-muted-foreground">Seats could not be loaded.</p>}

      {data && layout && (
        <SeatingPlanTools eventId={eventId} layout={layout} placed={placed} moving={movingPlan} onMoving={setMovingPlan} onRead={(file) => setReadFrom({ file })} />
      )}
      {data && layout && readFrom && (
        <LoadBoundary fallback={<p role="alert" className="text-sm text-destructive">This couldn't be loaded. Check your connection and reload the page.</p>}>
          <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Loading...</p>}>
            <ReadPlanDialog eventId={eventId} layout={layout} placed={placed} ticketTypes={active} file={readFrom.file} onClose={() => { setReadFrom(null); setMapRound(mapRound + 1); }} />
          </Suspense>
        </LoadBoundary>
      )}

      {data && layout && (total > 0 || layout.plan) && (
        <div className="space-y-3">
          {total > 0 && (
            <>
              <p className="text-sm text-muted-foreground">{total} seats: {open} free, {sold} sold or held, {off} off sale. Drag a section or the stage to place it.</p>
              {hasOrganizerPermission(user?.roles, "ticket:sell") && <p className="text-sm"><Link to={`/organizer/counter?eventId=${eventId}`} className="font-medium text-primary underline underline-offset-2">Sell or give seats at the counter</Link></p>}
              <ul className="flex flex-wrap gap-3 text-xs text-muted-foreground" aria-label="Seat colours">
                {active.map((ticket) => <li key={ticket.id} className="flex items-center gap-1"><span className={`h-3 w-3 rounded-sm border ${tiers.get(ticket.id)?.dot}`} aria-hidden="true" />{ticket.name}</li>)}
                <li className="flex items-center gap-1"><SeatDot className="bg-info" />Wheelchair seat</li>
                <li className="flex items-center gap-1"><SeatDot className="bg-success" />Companion seat</li>
                <li className="flex items-center gap-1"><SeatDot className="bg-warning" />Limited view</li>
                <li className="flex items-center gap-1"><span className="h-3 w-3 rounded-sm bg-foreground/60" aria-hidden="true" />Sold or held</li>
                <li className="flex items-center gap-1"><span className="h-3 w-3 rounded-sm bg-destructive" aria-hidden="true" />Off sale</li>
              </ul>
              {!movingTicketId && (
                <div className="space-y-1">
                  <p id="seat-tool-label" className="text-sm font-medium">Click a seat to</p>
                  <ToggleGroup type="single" variant="outline" size="sm" className="flex-wrap justify-start" aria-labelledby="seat-tool-label" value={tool} onValueChange={(value) => { if (value) { setTool(value as SeatTool); setSelectedId(null); } }}>
                    <ToggleGroupItem value="sale">Change its sale</ToggleGroupItem>
                    <ToggleGroupItem value="limited">Mark a limited view</ToggleGroupItem>
                    {allPlaced && <ToggleGroupItem value="view">See the view</ToggleGroupItem>}
                  </ToggleGroup>
                  <p className="text-sm text-muted-foreground">{TOOL_HELP[tool]}</p>
                </div>
              )}
            </>
          )}

          {movingTicketId && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-primary/40 bg-primary/5 p-3 text-sm" role="status">
              <span>Click a free seat of the same ticket type to move this buyer there.</span>
              <Button size="sm" variant="outline" onClick={() => setMovingTicketId(null)}>Cancel move</Button>
            </div>
          )}

          <SeatCanvas
            key={mapRound}
            seats={placed}
            layout={layout}
            ariaLabel="Hall map editor"
            seatClass={(seat) => {
              if (seat.id === selectedId) return "fill-foreground/20 stroke-foreground";
              if (seat.state === "taken") return "fill-foreground/60 stroke-foreground/60";
              if (seat.state === "blocked") return "fill-destructive/20 stroke-destructive";
              return tiers.get(seat.ticketTypeId)?.seat ?? "fill-background stroke-border";
            }}
            textClass={(seat) => (seat.state === "taken" ? "fill-background" : seat.state === "blocked" ? "fill-destructive" : "fill-foreground")}
            seatLabel={(seat) => `${typeName(seat.ticketTypeId)}, ${seat.section}, row ${seat.row}, seat ${seat.number}, ${seat.state === "available" ? "on sale" : seat.state === "blocked" ? "off sale" : "sold or held"}${seat.limitedView ? ", limited view" : ""}`}
            isPressed={(seat) => (tool === "limited" ? !!seat.limitedView : seat.state === "blocked")}
            onSeatClick={(seat) => void onSeatClick(seat)}
            editing={{ onSectionMoved: (name, typeId, dx, dy) => void onSectionMoved(name, typeId, dx, dy), onStageMoved: (x, y) => void onStageMoved(x, y), onObstacleMoved: (id, x, y) => void onObstacleMoved(id, x, y), ...(movingPlan && layout.plan ? { onPlanMoved: (x: number, y: number) => void onPlanMoved(x, y) } : {}) }}
          />
          {busy && <p className="text-xs text-muted-foreground" role="status">Saving...</p>}

          {selected && selected.state === "taken" && !movingTicketId && (
            <div className="rounded-md border p-3 text-sm space-y-2" role="status">
              <p className="font-medium">{typeName(selected.ticketTypeId)}, {selected.section} row {selected.row} seat {selected.number}</p>
              {selectedHolder ? (
                <>
                  <p>{selectedHolder.attendeeName} · ticket {selectedHolder.ticketCode}{selectedHolder.status === "USED" ? " · already used at the door" : ""}</p>
                  {selectedHolder.status === "ACTIVE"
                    ? <Button size="sm" variant="outline" onClick={() => setMovingTicketId(selectedHolder.ticketId)}>Move to another seat</Button>
                    : <p className="text-muted-foreground">A ticket that has been used cannot change seat.</p>}
                </>
              ) : <p className="text-muted-foreground">A buyer is paying for this seat right now. It is held for a few minutes.</p>}
            </div>
          )}

          <PlaceTools eventId={eventId} layout={layout} sections={allPlaced ? boxes : []} typeName={typeName} />

          <div className="flex flex-wrap items-end gap-2">
            <div className="grid gap-1"><Label htmlFor="stage-label" className="text-xs text-muted-foreground">Stage name</Label><Input id="stage-label" className="w-48" value={stageLabel ?? layout.stageLabel} onChange={(e) => setStageLabel(e.target.value)} maxLength={40} /></div>
            <Button size="sm" variant="outline" onClick={renameStage} disabled={stageLabel === null || saveHall.isPending}>Save stage name</Button>
          </div>

          {total > 0 && (allPlaced
            ? (
              <>
                <HallObstacles eventId={eventId} layout={layout} placed={placed} sectionNames={sectionNames} />
                <SeatPhotos eventId={eventId} layout={layout} placed={placed} />
                <SeatViewSettings eventId={eventId} layout={layout} sectionNames={sectionNames} />
              </>
            )
            : <p className="text-sm text-muted-foreground">Some seats were made before the hall map and have no place on it, so buyers can't see the view from them.</p>)}

          {total > 0 && <SeatRules eventId={eventId} layout={layout} />}

          {viewFrom && (
            <LoadBoundary fallback={<p role="alert" className="text-sm text-destructive">The view couldn't be loaded. Check your connection and reload the page.</p>}>
              <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Loading the view...</p>}>
                <SeatViewDialog seats={placed} layout={layout} seatIds={[viewFrom]} onClose={() => setViewFrom(null)} />
              </Suspense>
            </LoadBoundary>
          )}

          {total > 0 && (
            <div className="flex flex-wrap items-center gap-3 rounded-md border p-3">
              <SaveHallButton eventId={eventId} />
              <p className="min-w-0 flex-1 basis-60 text-sm text-muted-foreground">Keep the seats, stage and view under a name and use them for your next event in this hall.</p>
            </div>
          )}

          <ul className="flex flex-wrap gap-2">
            {active.filter((ticket) => placed.some((seat) => seat.ticketTypeId === ticket.id)).map((ticket) => {
              const typeSold = placed.some((seat) => seat.ticketTypeId === ticket.id && seat.state === "taken");
              if (typeSold) return null;
              return (
                <li key={ticket.id}>
                  {confirmRemove === ticket.id
                    ? <span className="flex flex-wrap items-center gap-2 text-sm">Remove all seats of {ticket.name}?<Button size="sm" variant="destructive" onClick={() => void removeType(ticket.id)} disabled={remove.isPending}>Remove seats</Button><Button size="sm" variant="outline" onClick={() => setConfirmRemove(null)}>Keep them</Button></span>
                    : <Button size="sm" variant="outline" onClick={() => setConfirmRemove(ticket.id)}>Remove seats of {ticket.name}</Button>}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {data && total === 0 && <UseSavedHall eventId={eventId} tickets={tickets} />}
      {data && total === 0 && (
        <details className="rounded-md border p-3">
          <summary className="cursor-pointer text-sm font-medium">Set up seats (only if you sell by seat)</summary>
          <div className="pt-3">{addForm}</div>
        </details>
      )}
      {data && total > 0 && (
        <details className="rounded-md border p-3">
          <summary className="cursor-pointer text-sm font-medium">Add another section (for example an extra balcony)</summary>
          <div className="pt-3">{addForm}</div>
        </details>
      )}
    </section>
  );
}
