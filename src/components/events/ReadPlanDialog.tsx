import { useEffect, useId, useMemo, useRef, useState } from "react";
import { FileUp, Undo2, ZoomIn, ZoomOut } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useImportSeats, useSaveHall, useUploadSeatingPlan } from "@/hooks/useEventSeats";
import { ApiError } from "@/lib/apiClient";
import type { PlacedSeat, SeatLayout } from "@/lib/seatMap";
import { readPlanFile, type ReadPlan } from "@/lib/seatReader/loadPlan";
import {
  changeEnds, countFrom, dropRows, MAX_HALL_SEATS, moveRows, numbersOf, renameRow, renameSection, repairRows, rowProblems, seatImport, seatsToCreate, sectionsOf, thingsToCheck,
} from "@/lib/seatReader/review";
import { seatsIn, seatTotal, type FoundPlan, type FoundRow } from "@/lib/seatReader/types";
import { SeatingPlanError } from "@/lib/seatingPlanFile";

/** One colour per section, cycling; the section's name says it in words. */
const DOTS = ["fill-primary", "fill-success", "fill-warning", "fill-info", "fill-destructive"];
const SWATCHES = ["bg-primary", "bg-success", "bg-warning", "bg-info", "bg-destructive"];
const ZOOMS = [1, 1.6, 2.5, 4];
const LEAVE_OUT = "";
const NEW_SECTION = " new";
const FIELD = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";

type Step =
  | { kind: "choose"; problem?: string; page?: number; pageCount?: number }
  | { kind: "reading"; message: string }
  | { kind: "review"; read: ReadPlan & { found: FoundPlan } };

interface Props {
  eventId: string;
  layout: SeatLayout;
  /** Seats that are on the map already; the new ones never change them. */
  placed: PlacedSeat[];
  ticketTypes: Array<{ id: string; name: string }>;
  /** The plan was just chosen elsewhere: start reading at once. */
  file?: File | null;
  onClose: () => void;
}

/** Reads the seats from the hall's own plan and shows them on it. The organizer checks and corrects; only then are they made. */
export default function ReadPlanDialog({ eventId, layout, placed, ticketTypes, file: given, onClose }: Props) {
  const [step, setStep] = useState<Step>({ kind: "choose" });
  const [file, setFile] = useState<File | null>(null);
  const work = useRef<AbortController | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const importSeats = useImportSeats(eventId);
  const uploadPlan = useUploadSeatingPlan(eventId);
  const saveHall = useSaveHall(eventId);
  const [opener] = useState(() => document.activeElement);
  const saving = importSeats.isPending || uploadPlan.isPending || saveHall.isPending;

  const start = async (chosen: File, page: number | null) => {
    work.current?.abort();
    const own = new AbortController();
    work.current = own;
    setFile(chosen);
    setStep({ kind: "reading", message: "Opening the plan…" });
    try {
      const read = await readPlanFile(chosen, page, { signal: own.signal, onProgress: (message) => { if (!own.signal.aborted) setStep({ kind: "reading", message }); } });
      if (own.signal.aborted) return;
      const { found } = read;
      if (found) setStep({ kind: "review", read: { ...read, found } });
      else setStep({ kind: "choose", page: read.page, pageCount: read.pageCount, problem: `We couldn't find rows of seats ${read.pageCount > 1 ? `on page ${read.page} of ${read.pageCount}. Is the plan on another page? Choose it below, or try` : "on this plan. Try"} the original PDF from the hall or a sharper picture. You can also add the rows yourself: close this and use "Set up seats".` });
    } catch (error) {
      if (own.signal.aborted) return;
      setStep({ kind: "choose", problem: error instanceof SeatingPlanError ? error.message : "The plan couldn't be read. Try again, or use another file." });
    }
  };

  const begun = useRef(false);
  useEffect(() => {
    if (given && !begun.current) { begun.current = true; void start(given, null); }
  });
  useEffect(() => () => work.current?.abort(), []);

  const create = async (rows: FoundRow[], typeOf: (section: string) => string | null, read: ReadPlan & { found: FoundPlan }) => {
    const body = seatImport(read.found, rows, typeOf, hallNow(placed, layout));
    try {
      const { created } = await importSeats.mutateAsync({ groups: body.groups, ...(body.stage ? { stage: body.stage } : {}) });
      // The seats are there now, so a picture that cannot be saved is told and nothing more.
      if (!layout.plan || placed.length === 0) {
        try {
          await uploadPlan.mutateAsync({ file: read.picture, aspect: read.aspect });
          await saveHall.mutateAsync({ plan: body.plan });
        } catch {
          toast.warning("The seats are made, but the picture of the plan couldn't be saved under them. You can upload it on the seat map.");
        }
      }
      toast.success(`${created} seats added from the plan.${read.pageCount > 1 ? " Is another floor on a different page? Read the plan again and choose that page." : ""}`);
      onClose();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "The seats couldn't be made. Check your connection and try again.");
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <DialogContent
        className="max-h-[95dvh] overflow-y-auto sm:max-w-5xl"
        onInteractOutside={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => { event.preventDefault(); if (opener instanceof HTMLElement) opener.focus(); }}
      >
        <DialogHeader>
          <DialogTitle className="pr-8">Read the seats from a plan</DialogTitle>
          <DialogDescription>
            {step.kind === "review" ? "Compare the dots with the plan and correct what is wrong. Nothing is made until you say so." : "We look for the rows and seat numbers on your seating plan. You check them before any seat is made."}
          </DialogDescription>
        </DialogHeader>

        <input
          ref={picker} type="file" className="hidden" aria-label="Seating plan to read" accept="image/png,image/jpeg,image/webp,application/pdf,.pdf"
          onChange={(event) => { const chosen = event.target.files?.[0]; event.target.value = ""; if (chosen) void start(chosen, null); }}
        />

        {step.kind === "choose" && (
          <div className="space-y-4">
            {step.problem && <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">{step.problem}</p>}
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
              <li>The PDF from the hall works best: its numbers are read exactly.</li>
              <li>A picture (PNG, JPG or WebP) works when the seat numbers are easy to read.</li>
              <li>The plan is read on this device.</li>
            </ul>
            {file && (step.pageCount ?? 1) > 1 && <PageChoice page={step.page!} pageCount={step.pageCount!} onPage={(page) => void start(file, page)} />}
            <Button type="button" onClick={() => picker.current?.click()}><FileUp className="mr-2 h-4 w-4" aria-hidden="true" />{step.problem ? "Choose another file" : "Choose the plan"}</Button>
          </div>
        )}

        {step.kind === "reading" && (
          <div className="space-y-4 py-6 text-center">
            <p role="status" className="text-sm">{step.message}</p>
            <div className="mx-auto h-1.5 w-48 overflow-hidden rounded-full bg-muted" aria-hidden="true"><div className="h-full w-full animate-pulse rounded-full bg-primary motion-reduce:animate-none" /></div>
            <p className="text-sm text-muted-foreground">A PDF takes a few seconds, a picture up to a minute.</p>
            <Button type="button" variant="outline" onClick={() => { work.current?.abort(); setStep({ kind: "choose" }); }}>Stop</Button>
          </div>
        )}

        {step.kind === "review" && file && (
          <Review
            key={`${file.name}-${step.read.page}`}
            read={step.read} ticketTypes={ticketTypes} existing={placed} saving={saving}
            onPage={(page) => void start(file, page)}
            onAnother={() => picker.current?.click()}
            onCreate={(rows, typeOf) => void create(rows, typeOf, step.read)}
            onCancel={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function PageChoice({ page, pageCount, onPage }: { page: number; pageCount: number; onPage: (page: number) => void }) {
  const id = useId();
  return (
    <div className="grid gap-1">
      <Label htmlFor={id} className="text-sm">Page of the PDF</Label>
      <select id={id} value={page} onChange={(event) => onPage(Number(event.target.value))} className={`${FIELD} max-w-32`}>
        {Array.from({ length: pageCount }, (_, i) => <option key={i} value={i + 1}>Page {i + 1}</option>)}
      </select>
    </div>
  );
}

/** Where the seats that are there lie, and on which side of them the stage is. Null for an empty hall. */
function hallNow(placed: PlacedSeat[], layout: SeatLayout) {
  if (placed.length === 0) return null;
  const [minX, maxX, minY, maxY] = placed.reduce(([a, b, c, d], { px, py }) => [Math.min(a, px), Math.max(b, px), Math.min(c, py), Math.max(d, py)], [Infinity, -Infinity, Infinity, -Infinity]);
  return { minX, maxX, minY, maxY, stageBelow: layout.stageY + layout.stageHeight / 2 > (minY + maxY) / 2 };
}

interface Checked { rows: FoundRow[]; types: Record<string, string> }

function Review({ read, ticketTypes, existing, saving, onPage, onAnother, onCreate, onCancel }: {
  read: ReadPlan & { found: FoundPlan };
  ticketTypes: Props["ticketTypes"];
  existing: PlacedSeat[];
  saving: boolean;
  onPage: (page: number) => void;
  onAnother: () => void;
  onCreate: (rows: FoundRow[], typeOf: (section: string) => string | null) => void;
  onCancel: () => void;
}) {
  const { found } = read;
  const id = useId();
  const [history, setHistory] = useState<Checked[]>(() => [{ rows: found.rows, types: Object.fromEntries(sectionsOf(found.rows).map((section) => [section, ticketTypes[0]?.id ?? LEAVE_OUT])) }]);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [zoom, setZoom] = useState(0);
  const [picture, setPicture] = useState("");
  const { rows, types } = history[history.length - 1];
  const sections = sectionsOf(rows);
  const typeOf = (section: string) => (Object.prototype.hasOwnProperty.call(types, section) ? types[section] : ticketTypes[0]?.id) || null;

  useEffect(() => {
    const url = URL.createObjectURL(read.picture);
    setPicture(url);
    return () => URL.revokeObjectURL(url);
  }, [read.picture]);

  /** Typing in one field is one step back, not one for every letter. */
  const lastField = useRef("");
  const change = (next: Partial<Checked>, field = "") => {
    const together = field !== "" && lastField.current === field && history.length > 1;
    lastField.current = field;
    setHistory([...(together ? history.slice(0, -1) : history.slice(-50)), { rows, types, ...next }]);
  };
  const undo = () => { lastField.current = ""; setHistory(history.slice(0, -1)); setChosen(new Set()); };

  const pick = (ids: string[], on: boolean) => {
    const next = new Set(chosen);
    ids.forEach((row) => (on ? next.add(row) : next.delete(row)));
    setChosen(next);
  };

  const notes = useMemo(() => thingsToCheck(found, read), [found, read]);
  const sold = rows.filter((row) => typeOf(row.section));
  const problems = new Map(rowProblems(sold).map((problem) => [problem.rowId, problem.text]));
  const total = seatsToCreate(rows, typeOf);
  const names = sections.map((section) => section.trim());
  const badName = (section: string) => {
    const name = section.trim();
    if (!name) return "Give this section a name.";
    if (names.filter((other) => other === name).length > 1) return "Two sections have this name. Give one another name, or move its rows to the other.";
    if (existing.some((seat) => seat.section === name)) return `Your hall already has a section "${name}". Use another name.`;
    return null;
  };
  const stop = total === 0 ? "Choose a ticket type for at least one section."
    : total + existing.length > MAX_HALL_SEATS ? `A hall can have at most ${MAX_HALL_SEATS} seats; this would make ${total + existing.length}. Leave a section out.`
      : problems.size > 0 || sections.some((section) => typeOf(section) && badName(section)) ? "Correct what is marked in red first." : null;

  const moveChosen = (target: string) => {
    if (!target) return;
    if (target !== NEW_SECTION) return change({ rows: moveRows(rows, chosen, target) });
    let number = sections.length + 1;
    while (sections.includes(`Section ${number}`)) number += 1;
    const from = rows.find((row) => chosen.has(row.id));
    const name = `Section ${number}`;
    change({ rows: moveRows(rows, chosen, name), types: { ...types, [name]: (from && typeOf(from.section)) ?? LEAVE_OUT } });
  };

  const { width, height } = found;
  const dot = Math.max(found.seatGap * 0.26, width / 900);
  const some = chosen.size > 0;
  const tool = (label: string, run: () => void, visible = label) => <Button type="button" size="sm" variant="outline" aria-label={label} onClick={run}>{visible}</Button>;

  return (
    <div className="space-y-4">
      <p role="status" className="text-sm font-medium">
        We found {seatTotal(found.rows)} seats in {found.rows.length} rows{read.pageCount > 1 ? ` on page ${read.page} of ${read.pageCount}` : ""}.
      </p>
      {notes.length > 0 && (
        <div className="rounded-md border border-warning/40 bg-warning/5 p-3 text-sm">
          <p className="font-medium">Please check</p>
          <ul className="list-disc space-y-1 pl-5 pt-1">{notes.map((note) => <li key={note}>{note}</li>)}</ul>
        </div>
      )}
      <div className="flex flex-wrap items-end gap-3">
        {read.pageCount > 1 && (
          <PageChoice page={read.page} pageCount={read.pageCount} onPage={onPage} />
        )}
        <Button type="button" variant="outline" onClick={onAnother}>Use another file</Button>
        <Button type="button" variant="outline" disabled={history.length < 2} onClick={undo}><Undo2 className="mr-2 h-4 w-4" aria-hidden="true" />Undo</Button>
      </div>

      <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
        <div className="space-y-2 lg:sticky lg:top-0 lg:self-start">
          <div className="relative">
            <div className="absolute right-2 top-2 z-10 flex gap-1 rounded-md border bg-background/90 p-1 shadow-sm">
              <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label="Make the plan larger" disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom(zoom + 1)}><ZoomIn className="h-4 w-4" aria-hidden="true" /></Button>
              <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label="Make the plan smaller" disabled={zoom === 0} onClick={() => setZoom(zoom - 1)}><ZoomOut className="h-4 w-4" aria-hidden="true" /></Button>
            </div>
            <div role="group" aria-label="The plan with the seats we found. The rows are listed after it." tabIndex={0} className="max-h-[55dvh] overflow-auto rounded-lg border bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <svg viewBox={`0 0 ${width} ${height}`} style={{ width: `${ZOOMS[zoom] * 100}%` }} className="block" aria-hidden="true" data-read-plan>
                {picture && <image href={picture} width={width} height={height} opacity={0.55} preserveAspectRatio="none" />}
                {rows.map((row) => {
                  const on = chosen.has(row.id);
                  const colour = typeOf(row.section) ? DOTS[sections.indexOf(row.section) % DOTS.length] : "fill-muted-foreground";
                  return (
                    <g key={row.id} data-row={row.row} className="cursor-pointer" onClick={() => pick([row.id], !on)}>
                      <polyline points={row.parts.flat().map((seat) => `${seat.x},${seat.y}`).join(" ")} fill="none" strokeWidth={dot * 0.7} className={problems.has(row.id) ? "stroke-destructive" : on ? "stroke-foreground" : "stroke-transparent"} />
                      {row.parts.flat().map((seat, i) => <circle key={i} cx={seat.x} cy={seat.y} r={on ? dot * 1.25 : dot} strokeWidth={dot * 0.35} className={`${colour} ${on ? "stroke-foreground" : "stroke-background"}`} />)}
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">Every dot is a seat. Tap a dot to choose its row.</p>
        </div>

        <div className="space-y-3">
          <div className="z-10 space-y-2 rounded-md border bg-background p-3 lg:sticky lg:top-0" role="group" aria-label="Change the chosen rows">
            <p className="text-sm font-medium" aria-live="polite">{some ? `${chosen.size} ${chosen.size === 1 ? "row" : "rows"} chosen` : "Choose rows to change them"}</p>
            {some && (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Label htmlFor={`${id}-move`} className="text-sm">Move to</Label>
                  <select id={`${id}-move`} value="" onChange={(event) => moveChosen(event.target.value)} className={`${FIELD} w-auto max-w-48`}>
                    <option value="">Choose…</option>
                    {sections.map((section) => <option key={section} value={section}>{section}</option>)}
                    <option value={NEW_SECTION}>A new section</option>
                  </select>
                  {tool("Leave out the chosen rows", () => { change({ rows: dropRows(rows, chosen) }); setChosen(new Set()); }, "Leave out")}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="w-24 text-sm">Left end</span>
                  {tool("Add a seat at the left end", () => change({ rows: changeEnds(rows, chosen, "left", "add", found.seatGap) }), "Add a seat")}
                  {tool("Take one off at the left end", () => change({ rows: changeEnds(rows, chosen, "left", "take", found.seatGap) }), "Take one off")}
                  {tool("Count from here: seat 1 at the left end", () => change({ rows: countFrom(rows, chosen, "left") }), "Count from here")}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="w-24 text-sm">Right end</span>
                  {tool("Add a seat at the right end", () => change({ rows: changeEnds(rows, chosen, "right", "add", found.seatGap) }), "Add a seat")}
                  {tool("Take one off at the right end", () => change({ rows: changeEnds(rows, chosen, "right", "take", found.seatGap) }), "Take one off")}
                  {tool("Count from here: seat 1 at the right end", () => change({ rows: countFrom(rows, chosen, "right") }), "Count from here")}
                </div>
              </>
            )}
          </div>

          {sections.map((section, index) => {
            const own = rows.filter((row) => row.section === section);
            const type = typeOf(section);
            const wrong = type ? badName(section) : null;
            const rowsWrong = own.some((row) => problems.has(row.id));
            const all = own.every((row) => chosen.has(row.id));
            return (
              // The place in the list, so that typing a new name keeps the field.
              <fieldset key={index} className="space-y-2 rounded-md border p-3">
                <legend className="flex items-center gap-1.5 px-1 text-sm font-medium">
                  <span className={`h-3 w-3 rounded-full ${type ? SWATCHES[index % SWATCHES.length] : "bg-muted-foreground"}`} aria-hidden="true" />{section.trim() || "Section without a name"}, {seatTotal(own)} seats
                </legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="grid content-start gap-1">
                    <Label htmlFor={`${id}-name-${index}`} className="text-sm">Section name</Label>
                    <Input
                      id={`${id}-name-${index}`} value={section} maxLength={40} aria-invalid={!!wrong} aria-describedby={wrong ? `${id}-wrong-${index}` : undefined}
                      onChange={(event) => {
                        const name = event.target.value;
                        // A name in use would melt two sections into one while typing; the spare space keeps them apart until it is unlike.
                        const safe = sections.some((other) => other !== section && other === name) ? `${name} ` : name;
                        const { [section]: _old, ...others } = types;
                        change({ rows: renameSection(rows, section, safe), types: { ...others, [safe]: type ?? LEAVE_OUT } }, `section-${index}`);
                      }}
                    />
                  </div>
                  <div className="grid content-start gap-1">
                    <Label htmlFor={`${id}-type-${index}`} className="text-sm">Ticket type</Label>
                    <select id={`${id}-type-${index}`} value={type ?? LEAVE_OUT} onChange={(event) => change({ types: { ...types, [section]: event.target.value } })} className={FIELD}>
                      {ticketTypes.map((ticket) => <option key={ticket.id} value={ticket.id}>{ticket.name}</option>)}
                      <option value={LEAVE_OUT}>Leave this section out</option>
                    </select>
                  </div>
                </div>
                {wrong && <p id={`${id}-wrong-${index}`} role="alert" className="text-sm text-destructive-ink">{wrong}</p>}
                {rowsWrong && (
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm text-destructive-ink">Some rows below need a correction.</p>
                    <Button type="button" size="sm" variant="outline" onClick={() => change({ rows: repairRows(rows, (name) => typeOf(name) !== null) })}>Correct them for me</Button>
                  </div>
                )}
                <details open={rowsWrong || undefined}>
                  <summary className="cursor-pointer py-1 text-sm font-medium">{own.length === 1 ? "1 row" : `${own.length} rows`}</summary>
                  <div className="space-y-1 pt-1">
                    <Button type="button" size="sm" variant="ghost" onClick={() => pick(own.map((row) => row.id), !all)}>{all ? "Choose none" : "Choose all"}</Button>
                    <ul className="space-y-1.5">
                      {own.map((row) => {
                        const problem = problems.get(row.id);
                        const doubt = [...(row.named ? [] : ["name is a guess"]), ...(row.numbered ? [] : ["seats counted by us"])].join(", ");
                        return (
                          <li key={row.id} className="space-y-1">
                            <div className="flex items-center gap-2">
                              <input type="checkbox" className="h-6 w-6 shrink-0" aria-label={`Choose row ${row.row || "without a name"} of ${section}`} checked={chosen.has(row.id)} onChange={(event) => pick([row.id], event.target.checked)} />
                              <Input value={row.row} maxLength={8} className="h-9 w-20 shrink-0" aria-label={`Name of row ${row.row} of ${section}`} aria-invalid={!!problem} aria-describedby={problem ? `${id}-${row.id}` : undefined} onChange={(event) => change({ rows: renameRow(rows, row.id, event.target.value) }, `row-${row.id}`)} />
                              <span className="min-w-0 text-sm">{seatsIn(row) === 1 ? "1 seat" : `${seatsIn(row)} seats`}: {numbersOf(row)}{doubt && <span className="block text-xs text-warning-ink">{doubt}</span>}</span>
                            </div>
                            {problem && <p id={`${id}-${row.id}`} className="text-sm text-destructive-ink">{problem}</p>}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                </details>
              </fieldset>
            );
          })}
        </div>
      </div>

      <DialogFooter className="gap-2 sm:items-center">
        {stop && <p role="status" className="text-sm text-destructive-ink sm:mr-auto">{stop}</p>}
        <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>Cancel</Button>
        <Button type="button" disabled={saving || stop !== null} onClick={() => onCreate(sold, typeOf)}>{saving ? "Making the seats…" : `Make ${total} seats`}</Button>
      </DialogFooter>
    </div>
  );
}
