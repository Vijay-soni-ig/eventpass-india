import { useMemo, useRef, useState, type FormEvent } from "react";
import { Armchair, Save } from "lucide-react";
import { toast } from "sonner";
import HallSketch from "@/components/events/HallSketch";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useApplySavedHall, useDeleteSavedHall, useRenameSavedHall, useSavedHallPreview, useSavedHalls, useSaveHallCopy, type SavedHall } from "@/hooks/useSavedHalls";
import type { OrganizerEventTicket } from "@/hooks/useEventTickets";
import { ApiError } from "@/lib/apiClient";
import { firstDrafts, LEAVE_OUT, NEW_TICKET, readDrafts, type BandDraft } from "@/lib/savedHallChoice";
import { seatTiers } from "@/lib/seatTiers";

const errorText = (err: unknown) => (err instanceof ApiError ? err.message : "We couldn't save that. Please try again.");
const seatsText = (count: number) => `${count.toLocaleString("en-IN")} ${count === 1 ? "seat" : "seats"}`;
const partsText = (hall: SavedHall) => `${seatsText(hall.seatCount)}: ${hall.bands.map((band) => band.name).join(", ")}`;

/** Rename or delete one saved hall, in place. */
function HallActions({ eventId, hall, onGone }: { eventId: string; hall: SavedHall; onGone?: () => void }) {
  const rename = useRenameSavedHall(eventId);
  const remove = useDeleteSavedHall(eventId);
  const [name, setName] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  if (name !== null) {
    const save = async (event: FormEvent) => {
      event.preventDefault();
      if (!name.trim()) { toast.error("Give the hall a name."); return; }
      try { await rename.mutateAsync({ id: hall.id, name: name.trim() }); toast.success("Hall renamed."); setName(null); }
      catch (err) { toast.error(errorText(err)); }
    };
    return (
      <form onSubmit={(event) => void save(event)} className="flex flex-wrap items-end gap-2">
        <div className="grid gap-1"><Label htmlFor={`hall-name-${hall.id}`} className="text-xs text-muted-foreground">New name for {hall.name}</Label><Input id={`hall-name-${hall.id}`} autoFocus value={name} onChange={(event) => setName(event.target.value)} maxLength={80} /></div>
        <Button type="submit" size="sm" disabled={rename.isPending}>Save name</Button>
        <Button type="button" size="sm" variant="outline" onClick={() => setName(null)}>Cancel</Button>
      </form>
    );
  }
  if (asking) {
    const go = async () => {
      try { await remove.mutateAsync(hall.id); toast.success(`${hall.name} deleted.`); onGone?.(); }
      catch (err) { toast.error(errorText(err)); setAsking(false); }
    };
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm" role="group" aria-label={`Delete ${hall.name}`}>
        <span>Delete {hall.name}? Events that use it keep their seats.</span>
        <Button type="button" size="sm" variant="destructive" autoFocus onClick={() => void go()} disabled={remove.isPending}>Delete hall</Button>
        <Button type="button" size="sm" variant="outline" onClick={() => setAsking(false)}>Keep it</Button>
      </div>
    );
  }
  return (
    <div className="flex gap-2">
      <Button type="button" size="sm" variant="outline" aria-label={`Rename ${hall.name}`} onClick={() => setName(hall.name)}>Rename</Button>
      <Button type="button" size="sm" variant="ghost" className="text-destructive-ink" aria-label={`Delete ${hall.name}`} onClick={() => setAsking(true)}>Delete</Button>
    </div>
  );
}

/** Keeps the hall of this event under a name, to use for other events. */
export function SaveHallButton({ eventId }: { eventId: string }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const { data: halls = [] } = useSavedHalls(eventId, open);
  const save = useSaveHallCopy(eventId);
  const same = halls.find((hall) => hall.name.toLowerCase() === name.trim().toLowerCase());

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) { setError("Give the hall a name, for example Town Hall."); return; }
    try {
      const { hall } = await save.mutateAsync({ name: name.trim(), ...(same ? { replaceId: same.id } : {}) });
      toast.success(`${hall.name} is saved. You can use it in any event without seats.`);
      setOpen(false); setName("");
    } catch (err) { setError(errorText(err)); }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setError(""); }}>
      <DialogTrigger asChild><Button type="button" size="sm" variant="outline"><Save className="mr-2 h-4 w-4" aria-hidden="true" />Save this hall</Button></DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="pr-8">Save this hall</DialogTitle>
          <DialogDescription>Keeps the seats, stage, heights, photos and seating plan, so you can use them in your next event. Tickets and buyers are not part of it.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} noValidate className="space-y-3">
          <div className="grid gap-1.5">
            <Label htmlFor="save-hall-name">Name of the hall</Label>
            <Input id="save-hall-name" value={name} onChange={(event) => { setName(event.target.value); setError(""); }} maxLength={80} aria-invalid={!!error} aria-describedby="save-hall-note" />
            <p id="save-hall-note" aria-live="polite" className={`text-sm ${error ? "text-destructive-ink" : "text-muted-foreground"}`}>
              {error || (same ? `You already saved a hall called ${same.name}. This hall will take its place; events that use it stay as they are.` : "For example the name of the venue.")}
            </p>
          </div>
          <Button type="submit" disabled={save.isPending}>{save.isPending ? "Saving..." : same ? `Replace ${same.name}` : "Save hall"}</Button>
        </form>
        {halls.length > 0 && (
          <div className="space-y-2 border-t pt-4">
            <h3 className="text-sm font-semibold">Halls you saved</h3>
            <ul className="space-y-3">
              {halls.map((hall) => (
                <li key={hall.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <div className="min-w-0"><p className="font-medium">{hall.name}</p><p className="text-muted-foreground">{partsText(hall)}</p></div>
                  <HallActions eventId={eventId} hall={hall} />
                </li>
              ))}
            </ul>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** For an event without seats: takes a hall that was saved before. Shows nothing while there is none. */
export function UseSavedHall({ eventId, tickets }: { eventId: string; tickets: OrganizerEventTicket[] }) {
  const { data: halls = [] } = useSavedHalls(eventId);
  const [open, setOpen] = useState(false);
  if (halls.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/40 bg-primary/5 p-4">
      <div className="min-w-0 text-sm">
        <p className="font-semibold">Use a saved hall</p>
        <p className="text-muted-foreground">You have {halls.length === 1 ? `${halls[0].name} saved` : `${halls.length} halls saved`}. Its seats, stage and view come into this event in one step.</p>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild><Button type="button"><Armchair className="mr-2 h-4 w-4" aria-hidden="true" />Choose a hall</Button></DialogTrigger>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle className="pr-8">Use a saved hall</DialogTitle>
            <DialogDescription>Choose the hall, then say which ticket each part is sold as. You can change everything afterwards.</DialogDescription>
          </DialogHeader>
          <HallChooser eventId={eventId} halls={halls} tickets={tickets} onDone={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

function HallChooser({ eventId, halls, tickets, onDone }: { eventId: string; halls: SavedHall[]; tickets: OrganizerEventTicket[]; onDone: () => void }) {
  const [hallId, setHallId] = useState(halls[0].id);
  const hall = halls.find((one) => one.id === hallId) ?? halls[0];
  return (
    <div className="space-y-5">
      <RadioGroup value={hall.id} onValueChange={setHallId} aria-label="Saved halls" className="gap-2">
        {halls.map((one) => (
          <div key={one.id} className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 ${one.id === hall.id ? "border-primary" : ""}`}>
            <div className="flex min-w-0 items-start gap-3">
              <RadioGroupItem id={`hall-${one.id}`} value={one.id} className="mt-1" aria-describedby={`hall-parts-${one.id}`} />
              <div className="min-w-0 text-sm"><Label htmlFor={`hall-${one.id}`} className="font-medium">{one.name}</Label><p id={`hall-parts-${one.id}`} className="text-muted-foreground">{partsText(one)}</p></div>
            </div>
            {one.id === hall.id && <HallActions eventId={eventId} hall={one} onGone={halls.length === 1 ? onDone : undefined} />}
          </div>
        ))}
      </RadioGroup>
      <HallParts key={`${hall.id}${hall.updatedAt}`} eventId={eventId} hall={hall} tickets={tickets} onDone={onDone} />
    </div>
  );
}

function HallParts({ eventId, hall, tickets, onDone }: { eventId: string; hall: SavedHall; tickets: OrganizerEventTicket[]; onDone: () => void }) {
  const usable = useMemo(() => tickets.filter((ticket) => ticket.status !== "ARCHIVED"), [tickets]);
  const [drafts, setDrafts] = useState<BandDraft[]>(() => firstDrafts(hall.bands, usable));
  const [error, setError] = useState<ReturnType<typeof readDrafts>["error"]>(null);
  const preview = useSavedHallPreview(eventId, hall);
  const apply = useApplySavedHall(eventId);
  const form = useRef<HTMLFormElement>(null);
  const tiers = useMemo(() => seatTiers(hall.bands.map((band, index) => ({ id: String(index), price: band.price }))), [hall.bands]);
  const change = (index: number, part: Partial<BandDraft>) => { setDrafts(drafts.map((draft, i) => (i === index ? { ...draft, ...part } : draft))); setError(null); };
  const taken = (id: string) => drafts[Number(id)]?.as !== LEAVE_OUT;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const read = readDrafts(hall.bands, drafts, usable);
    setError(read.error);
    if (read.error) { form.current?.querySelector<HTMLElement>(`#band-${read.error.field ?? "as"}-${Math.max(read.error.band, 0)}`)?.focus(); return; }
    try {
      const { created } = await apply.mutateAsync({ id: hall.id, bands: read.choices });
      toast.success(`${hall.name} is in this event: ${seatsText(created)}.`);
      onDone();
    } catch (err) { setError({ band: -1, field: null, message: errorText(err) }); }
  };

  return (
    <form ref={form} onSubmit={(event) => void submit(event)} noValidate className="space-y-4">
      {preview.isError && <p className="text-sm text-muted-foreground">The picture of the hall could not be loaded. You can still use the hall.</p>}
      {preview.isLoading && <p role="status" className="text-sm text-muted-foreground">Loading the hall...</p>}
      {preview.data && (
        <HallSketch
          seats={preview.data.seats} layout={preview.data.layout} label={`${hall.name}: ${partsText(hall)}`} className="max-h-64"
          seatClass={(seat) => (taken(seat.ticketTypeId) ? tiers.get(seat.ticketTypeId)?.seat ?? "" : "fill-transparent stroke-border")}
        />
      )}
      <fieldset className="space-y-3">
        <legend className="mb-2 text-sm font-semibold">What each part is sold as</legend>
        {hall.bands.map((band, index) => {
          const wrong = error?.band === index ? error : null;
          return (
            <div key={index} role="group" aria-label={band.name} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-[1fr_1.2fr]">
              <div className="text-sm">
                <p className="flex items-center gap-2 font-medium"><span className={`h-3 w-3 rounded-sm border ${tiers.get(String(index))?.dot}`} aria-hidden="true" />{band.name}</p>
                <p className="text-muted-foreground">{seatsText(band.seats)} · {band.sections.join(", ")}</p>
              </div>
              <div className="grid gap-2">
                <div className="grid gap-1">
                  <Label htmlFor={`band-as-${index}`} className="text-xs text-muted-foreground">Ticket for {band.name}</Label>
                  <select id={`band-as-${index}`} value={drafts[index].as} onChange={(event) => change(index, { as: event.target.value })} className="h-10 min-w-0 rounded-md border border-input bg-background px-3 text-sm">
                    <option value={NEW_TICKET}>Make a new ticket</option>
                    {usable.map((ticket) => <option key={ticket.id} value={ticket.id}>{ticket.name}</option>)}
                    <option value={LEAVE_OUT}>Leave this part out</option>
                  </select>
                </div>
                {drafts[index].as === NEW_TICKET && (
                  <div className="grid grid-cols-[1.6fr_1fr] gap-2">
                    <div className="grid gap-1"><Label htmlFor={`band-name-${index}`} className="text-xs text-muted-foreground">Ticket name</Label><Input id={`band-name-${index}`} value={drafts[index].name} onChange={(event) => change(index, { name: event.target.value })} maxLength={160} aria-invalid={wrong?.field === "name"} aria-describedby={wrong ? "hall-error" : undefined} /></div>
                    <div className="grid gap-1"><Label htmlFor={`band-price-${index}`} className="text-xs text-muted-foreground">Price (₹)</Label><Input id={`band-price-${index}`} type="number" inputMode="decimal" min={0} step="0.01" value={drafts[index].price} onChange={(event) => change(index, { price: event.target.value })} aria-invalid={wrong?.field === "price"} aria-describedby={wrong ? "hall-error" : undefined} /></div>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </fieldset>
      {error && <p id="hall-error" role="alert" className="text-sm text-destructive-ink">{error.message}</p>}
      <Button type="submit" disabled={apply.isPending}>{apply.isPending ? "Adding the hall..." : "Add this hall to the event"}</Button>
    </form>
  );
}
