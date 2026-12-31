import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { CheckCircle2, Loader2, Minus, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import SaleSeats from "@/components/organizer/counter/SaleSeats";
import SaleView from "@/components/organizer/counter/SaleView";
import { useCounterSale, useMakeSale, type CounterSetup } from "@/hooks/organizer/useCounterSales";
import { ApiError } from "@/lib/apiClient";
import { GUEST_REASONS, lostSeats, MAX_COUNTER_TICKETS, parsePrice, PAY_METHODS, saleLines, todayAt, visitDays, type CounterTicketType, type GuestReason, type PayMethod, type SaleKind } from "@/lib/counterSale";
import { formatShortDate } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/money";
import { shortSeat, type MapSeat, type SeatLayout } from "@/lib/seatMap";

interface Props {
  event: CounterSetup["event"];
  types: CounterTicketType[];
  seats: MapSeat[];
  layout: SeatLayout;
}

const EMPTY = { name: "", email: "", phone: "", reference: "", note: "" };

/** Choosing the tickets, who they are for, and how they were paid; then the tickets themselves. */
export default function SaleForm({ event, types, seats, layout }: Props) {
  const [selected, setSelected] = useState<string[]>([]);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [chosenKind, setKind] = useState<SaleKind | null>(null);
  const [prices, setPrices] = useState<Record<string, string>>({});
  // The next buyer mostly pays the same way as the last one.
  const [method, setMethod] = useState<PayMethod>("CASH");
  const [chosenReason, setReason] = useState<GuestReason | null>(null);
  const [person, setPerson] = useState(EMPTY);
  const days = useMemo(() => visitDays(event.startDate, event.endDate, todayAt(event.timezone)), [event]);
  const [chosenDay, setVisitDate] = useState("");
  const visitDate = days.includes(chosenDay) ? chosenDay : (days[0] ?? "");
  const [problem, setProblem] = useState("");
  const [doneId, setDoneId] = useState<string | null>(null);
  /** One key for one buyer: pressing again after a lost connection can never sell twice. */
  const [idempotencyKey, setKey] = useState(() => crypto.randomUUID());
  /** The last press got no answer. The sale may have been made, so its own seats look sold: they are not lost to someone else. */
  const [unanswered, setUnanswered] = useState(false);
  const [madeBefore, setMadeBefore] = useState(false);
  const make = useMakeSale(event.id);
  const done = useCounterSale(event.id, doneId);
  const heading = useRef<HTMLHeadingElement>(null);
  const problemBox = useRef<HTMLParagraphElement>(null);

  const bySeat = useMemo(() => new Map(seats.map((seat) => [seat.id, seat])), [seats]);
  const lost = useMemo(() => (make.isPending || doneId || unanswered ? [] : lostSeats(seats, selected)), [doneId, make.isPending, seats, selected, unanswered]);
  const lines = saleLines(types, seats, selected, quantities);
  const typeOf = new Map(types.map((type) => [type.id, type]));
  // Only a one-day ticket needs a day.
  const asksDay = event.asksVisitDate && (lines.length > 0 ? lines.map((line) => typeOf.get(line.eventTicketTypeId)!) : types).some((type) => !type.allDays);
  const count = lines.reduce((sum, line) => sum + line.quantity, 0);
  const allFree = lines.length > 0 && lines.every((line) => typeOf.get(line.eventTicketTypeId)?.price === 0);
  const kind: SaleKind = chosenKind ?? (allFree ? "GUEST" : "SALE");
  const reason: GuestReason = chosenReason ?? (allFree ? "FREE_ENTRY" : "GUEST");
  const priceText = (type: CounterTicketType) => prices[type.id] ?? String(type.price);
  const total = lines.reduce((sum, line) => sum + (parsePrice(priceText(typeOf.get(line.eventTicketTypeId)!)) ?? 0) * line.quantity, 0);
  const currency = lines.length > 0 ? typeOf.get(lines[0].eventTicketTypeId)!.currency : "INR";
  const seatedTypes = useMemo(() => types.filter((type) => type.seated), [types]);
  const chooseSeats = useCallback((next: string[]) => { setSelected(next); setProblem(""); }, []);
  const plainTypes = types.filter((type) => !type.seated);

  useEffect(() => { if (done.data) heading.current?.focus(); }, [done.data?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const fail = (text: string) => { setProblem(text); window.setTimeout(() => problemBox.current?.focus(), 0); };
  const set = (field: keyof typeof EMPTY) => (change: { target: { value: string } }) => setPerson((current) => ({ ...current, [field]: change.target.value }));
  const setQuantity = (type: CounterTicketType, value: number) => setQuantities((current) => ({ ...current, [type.id]: Math.max(0, Math.min(value, type.remaining, MAX_COUNTER_TICKETS)) }));

  const startAgain = () => {
    setSelected([]); setQuantities({}); setKind(null); setPrices({}); setReason(null); setPerson(EMPTY); setProblem(""); setDoneId(null); setUnanswered(false); setMadeBefore(false);
    setKey(crypto.randomUUID());
  };

  const submit = async (submitted: FormEvent) => {
    submitted.preventDefault();
    if (make.isPending) return;
    if (count === 0) return fail("Choose at least one ticket.");
    if (count > MAX_COUNTER_TICKETS) return fail(`One sale can hold at most ${MAX_COUNTER_TICKETS} tickets.`);
    if (lost.length > 0) return fail(`${lost.map(shortSeat).join(", ")} ${lost.length === 1 ? "was" : "were"} just sold to someone else. Take ${lost.length === 1 ? "it" : "them"} off and choose another.`);
    const wrong = kind === "SALE" ? lines.map((line) => typeOf.get(line.eventTicketTypeId)!).find((type) => !parsePrice(priceText(type))) : undefined;
    if (wrong) return fail(parsePrice(priceText(wrong)) === 0 ? wrong.price === 0 && lines.length > 1 ? `${wrong.name} is free, so it can't be in a paid sale. Take it off, finish this sale, then give it as a guest ticket.` : `Enter what the buyer paid for ${wrong.name}, or choose Guest ticket if it is free.` : `Check the price of ${wrong.name}. Write it like 500 or 499.50.`);
    if (asksDay && !visitDate) return fail("Choose the day of the visit.");
    setProblem("");
    try {
      const sale = await make.mutateAsync({
        idempotencyKey,
        input: {
          eventId: event.id, kind,
          lines: lines.map((line) => (kind === "SALE" ? { ...line, unitPrice: parsePrice(priceText(typeOf.get(line.eventTicketTypeId)!))! } : line)),
          attendeeName: person.name.trim(), attendeeEmail: person.email.trim(), attendeePhone: person.phone.trim(), note: person.note.trim(),
          ...(asksDay ? { visitDate } : {}),
          ...(kind === "SALE" ? { method, reference: person.reference.trim() } : { guestReason: reason }),
        },
      });
      setDoneId(sale.id);
    } catch (error) {
      const answered = error instanceof ApiError && error.status < 500;
      const reused = error instanceof ApiError && error.body?.code === "IDEMPOTENCY_KEY_REUSED";
      setUnanswered(!answered || reused);
      setMadeBefore(reused);
      fail(answered
        ? `${error.message}${reused ? " You find it under Sales so far." : ""}`
        : "No answer came back. Check your internet and press again with the same details: it never sells twice.");
    }
  };

  if (doneId && done.data) {
    const sale = done.data;
    return (
      <section aria-labelledby="sale-done" className="space-y-4 rounded-xl border border-success/40 bg-card p-4 sm:p-5">
        <h2 id="sale-done" ref={heading} tabIndex={-1} className="flex items-center gap-2 text-lg font-semibold outline-none"><CheckCircle2 className="h-6 w-6 shrink-0 text-success-ink" aria-hidden="true" />{sale.tickets.length === 1 ? "The ticket is ready" : `${sale.tickets.length} tickets are ready`}</h2>
        <SaleView sale={sale} actions={<Button type="button" onClick={startAgain}>Start a new sale</Button>} />
      </section>
    );
  }

  return (
    <form onSubmit={(submitted) => void submit(submitted)} noValidate className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0 space-y-5">
        {seats.length > 0 && (
          <section aria-label="Choose seats" className="rounded-xl border bg-card p-4">
            <SaleSeats types={seatedTypes} seats={seats} layout={layout} selected={selected} onChange={chooseSeats} />
          </section>
        )}
        {plainTypes.length > 0 && (
          <section aria-labelledby="counter-plain" className="rounded-xl border bg-card p-4">
            <h2 id="counter-plain" className="font-semibold">{seats.length > 0 ? "Tickets without a seat" : "Tickets"}</h2>
            <ul className="divide-y">
              {plainTypes.map((type) => {
                const quantity = quantities[type.id] ?? 0;
                return (
                  <li key={type.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="font-medium">{type.name}</p>
                      <p className="text-sm text-muted-foreground">{type.price > 0 ? formatMoney(type.price, { currency: type.currency }) : "Free"} · {type.remaining === 0 ? "sold out" : `${type.remaining} left`}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button type="button" size="icon" variant="outline" className="h-11 w-11 md:h-9 md:w-9" aria-label={`One ${type.name} ticket less`} disabled={quantity === 0} onClick={() => setQuantity(type, quantity - 1)}><Minus className="h-4 w-4" /></Button>
                      <Input inputMode="numeric" aria-label={`Number of ${type.name} tickets`} value={String(quantity)} onFocus={(focused) => focused.target.select()} onChange={(change) => setQuantity(type, Number(change.target.value.replace(/\D/g, "")) || 0)} className="h-11 w-16 text-center md:h-9" />
                      <Button type="button" size="icon" variant="outline" className="h-11 w-11 md:h-9 md:w-9" aria-label={`One more ${type.name} ticket`} disabled={quantity >= Math.min(type.remaining, MAX_COUNTER_TICKETS)} onClick={() => setQuantity(type, quantity + 1)}><Plus className="h-4 w-4" /></Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>

      <div className="space-y-4 rounded-xl border bg-card p-4 lg:sticky lg:top-4">
        <h2 className="font-semibold">{count === 0 ? "No tickets chosen yet" : `${count} ticket${count === 1 ? "" : "s"}`}</h2>
        {lost.length > 0 && (
          <div role="alert" className="space-y-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
            <p>{lost.map(shortSeat).join(", ")} {lost.length === 1 ? "was" : "were"} just sold to someone else.</p>
            <Button type="button" size="sm" variant="outline" onClick={() => { const gone = new Set(lost.map((seat) => seat.id)); setSelected((current) => current.filter((id) => !gone.has(id))); }}>Take {lost.length === 1 ? "it" : "them"} off</Button>
          </div>
        )}
        {selected.length > 0 && (
          <ul aria-label="Chosen seats" className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto">
            {selected.flatMap((id) => bySeat.get(id) ?? []).map((seat) => {
              const extra = seat.state === "blocked" ? "off sale online" : seat.accessible ? "wheelchair" : seat.companionOf ? "companion" : seat.limitedView ? "limited view" : "";
              return (
                <li key={seat.id} className="flex items-center rounded-full border bg-secondary/50 pl-3 text-sm">
                  {shortSeat(seat)}{extra && <span className="ml-1 text-xs text-muted-foreground">({extra})</span>}
                  <button type="button" aria-label={`Take off ${shortSeat(seat)}`} onClick={() => setSelected((current) => current.filter((id) => id !== seat.id))} className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:h-7 md:w-7"><X className="h-3.5 w-3.5" aria-hidden="true" /></button>
                </li>
              );
            })}
          </ul>
        )}

        <ToggleGroup type="single" variant="outline" value={kind} onValueChange={(value) => { if (value) setKind(value as SaleKind); }} aria-label="Paid or free" className="grid grid-cols-2 gap-2">
          <ToggleGroupItem value="SALE" className="h-11 md:h-10">Paid here</ToggleGroupItem>
          <ToggleGroupItem value="GUEST" className="h-11 md:h-10">Guest ticket</ToggleGroupItem>
        </ToggleGroup>

        {kind === "SALE" ? (
          <>
            {lines.map((line) => {
              const type = typeOf.get(line.eventTicketTypeId)!;
              return (
                <div key={type.id} className="grid gap-1">
                  <Label htmlFor={`price-${type.id}`}>Price of one {type.name} ticket{line.quantity > 1 ? ` (${line.quantity} chosen)` : ""}</Label>
                  <Input id={`price-${type.id}`} inputMode="decimal" autoComplete="off" value={priceText(type)} onChange={(change) => setPrices((current) => ({ ...current, [type.id]: change.target.value }))} aria-describedby={`list-${type.id}`} />
                  <p id={`list-${type.id}`} className="text-xs text-muted-foreground">Normal price {formatMoney(type.price, { currency: type.currency })}.</p>
                </div>
              );
            })}
            <div className="grid gap-1.5">
              <p id="counter-method" className="text-sm font-medium">How was it paid?</p>
              <ToggleGroup type="single" variant="outline" value={method} onValueChange={(value) => { if (value) setMethod(value as PayMethod); }} aria-labelledby="counter-method" className="flex flex-wrap justify-start gap-1.5">
                {PAY_METHODS.map(({ value, label }) => <ToggleGroupItem key={value} value={value} className="h-11 px-3 md:h-9">{label}</ToggleGroupItem>)}
              </ToggleGroup>
            </div>
            {method !== "CASH" && (
              <div className="grid gap-1.5"><Label htmlFor="counter-reference">Payment reference (optional)</Label><Input id="counter-reference" maxLength={80} autoComplete="off" value={person.reference} onChange={set("reference")} /></div>
            )}
          </>
        ) : (
          <div className="grid gap-1.5">
            <Label htmlFor="counter-reason">Why is it free?</Label>
            <Select value={reason} onValueChange={(value) => setReason(value as GuestReason)}>
              <SelectTrigger id="counter-reason"><SelectValue /></SelectTrigger>
              <SelectContent>{GUEST_REASONS.map(({ value, label }) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        )}

        {asksDay && (
          <div className="grid gap-1.5">
            <Label htmlFor="counter-day">Day of the visit</Label>
            <Select value={visitDate} onValueChange={setVisitDate}>
              <SelectTrigger id="counter-day"><SelectValue placeholder="No days left" /></SelectTrigger>
              <SelectContent>{days.map((day) => <SelectItem key={day} value={day}>{formatShortDate(day)}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        )}

        <div className="grid gap-1.5"><Label htmlFor="counter-name">Name (optional)</Label><Input id="counter-name" maxLength={200} autoComplete="off" placeholder="Guest" value={person.name} onChange={set("name")} /></div>
        <div className="grid gap-1.5"><Label htmlFor="counter-email">Email (optional)</Label><Input id="counter-email" type="email" maxLength={254} autoComplete="off" value={person.email} onChange={set("email")} aria-describedby="counter-email-help" /><p id="counter-email-help" className="text-xs text-muted-foreground">The tickets are sent here as a PDF. Without it, print them or let the buyer photograph the QR code.</p></div>
        <div className="grid gap-1.5"><Label htmlFor="counter-phone">Phone (optional)</Label><Input id="counter-phone" type="tel" maxLength={20} autoComplete="off" value={person.phone} onChange={set("phone")} /></div>
        <div className="grid gap-1.5"><Label htmlFor="counter-note">Note for your team (optional)</Label><Input id="counter-note" maxLength={300} autoComplete="off" value={person.note} onChange={set("note")} /></div>

        {problem && <p ref={problemBox} role="alert" tabIndex={-1} className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm outline-none">{problem}</p>}
        {madeBefore && <Button type="button" variant="outline" className="w-full" onClick={startAgain}>Start a new sale</Button>}
        <Button type="submit" size="lg" className="w-full" disabled={make.isPending || (doneId !== null && done.isLoading)}>
          {make.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
          {make.isPending ? "Making the tickets…" : count === 0 ? (kind === "SALE" ? "Sell tickets" : "Give tickets") : kind === "SALE" ? `Sell ${count} for ${formatMoney(total, { currency })}` : `Give ${count} guest ticket${count === 1 ? "" : "s"}`}
        </Button>
        {kind === "SALE" && <p className="text-xs text-muted-foreground">Take the money first. It stays with you, and ExhibitTix charges no fee on it.</p>}
      </div>
    </form>
  );
}
