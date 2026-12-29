import { useEffect, useMemo, useState } from "react";
import { siteOrigin } from "@/lib/nativeApp";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Accessibility, ArrowLeft, Check, CheckCircle2, Clock, Copy, EyeOff, MessageCircle, Share2 } from "lucide-react";
import { toast } from "sonner";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import SeoHead from "@/components/SeoHead";
import HallSketch from "@/components/events/HallSketch";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCountdown, useCountdown } from "@/hooks/useCountdown";
import { usePublicSeats } from "@/hooks/usePublicSeats";
import { endSeatGroup, groupUnits, useSeatGroup, type GroupSeat } from "@/hooks/useSeatGroups";
import { ApiError } from "@/lib/apiClient";
import { formatEventDays } from "@/lib/eventDates";
import { ticketPrice } from "@/lib/eventTicketBasket";
import { formatPlace } from "@/lib/place";
import { seatRange, shortSeat } from "@/lib/seatMap";

const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });

/** Seats that friends keep together. Everyone with the link takes and pays for their own; the rest see it within seconds. */
export default function SeatsTogether() {
  const { token } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const { data: group, isLoading, error, refetch } = useSeatGroup(token);
  const left = useCountdown(group?.status === "open" ? group.expiresAt : null);
  const [copied, setCopied] = useState(false);
  const { data: hall } = usePublicSeats(group && group.status !== "not_on_sale" ? group.event.id : undefined, token);
  const mapSeats = useMemo(() => hall?.seats ?? [], [hall?.seats]);
  const over = left !== null && left <= 0;
  // The time ran out on this screen: ask what is still true.
  useEffect(() => { if (over) void refetch(); }, [over, refetch]);

  const page = (content: React.ReactNode) => (
    <div className="min-h-screen bg-background">
      <SeoHead title="Seats together | ExhibitTix" robots="noindex, nofollow" />
      <Header />
      <main className="container mx-auto max-w-2xl px-4 py-8">{content}</main>
      <Footer />
    </div>
  );
  if (isLoading) return page(<div role="status" aria-label="Loading the seats"><Skeleton className="h-10 w-2/3" /><Skeleton className="mt-4 h-72 w-full" /></div>);
  if (!group || !token) {
    return page(error instanceof ApiError && error.status === 404
      ? <div className="space-y-4 py-12 text-center"><h1 className="font-display text-2xl font-semibold">We can't find these seats</h1><p className="text-muted-foreground">Check that you opened the whole link, or ask your friend to send it again.</p><Button asChild><Link to="/events">Find events</Link></Button></div>
      : <ErrorState title="Seats unavailable" description="We couldn't load these seats. Please try again." onRetry={() => void refetch()} />);
  }

  const { event, seats } = group;
  const open = group.status === "open" && !over;
  const units = groupUnits(seats);
  const free = seats.filter((seat) => seat.state === "free");
  const mine = seats.filter((seat) => seat.mine && seat.state === "taken");
  const kept = new Map(seats.map((seat) => [seat.id, seat]));
  const url = `${siteOrigin()}/together/${token}`;
  const message = `Seats together for ${event.title}. Take yours before ${clock(group.expiresAt)}:`;
  const buy = (chosen: GroupSeat[]) => `/event/${event.id}/tickets?seats=${chosen.map((seat) => seat.id).join(",")}&group=${encodeURIComponent(token)}`;
  const total = free.reduce((sum, seat) => sum + seat.price, 0);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch { toast.error("Could not copy the link. Press and hold it to copy it yourself."); }
  };
  const share = async () => {
    try { await navigator.share({ title: event.title, text: message, url }); }
    catch { /* The person closed the share sheet; nothing to do. */ }
  };
  const giveBack = async () => {
    const sure = await confirm({
      title: "Give the free seats back?",
      description: `${free.length === 1 ? "The seat" : `The ${free.length} seats`} nobody has bought can then be bought by anyone. Tickets your friends already have stay valid.`,
      confirmLabel: "Give them back", cancelLabel: "Keep them", destructive: true,
    });
    if (!sure) return;
    try {
      await endSeatGroup(token);
      await queryClient.invalidateQueries({ queryKey: ["seat-groups"] });
      toast.success("The free seats are on sale for everyone again.");
      navigate(`/event/${event.id}`);
    } catch (err) { toast.error(err instanceof ApiError ? err.message : "We couldn't do that. Please try again."); }
  };
  const status = (seat: GroupSeat) => seat.state === "free" ? "Available" : seat.state === "paying" ? (seat.mine ? "You started paying for this seat" : "Someone is paying for it now") : seat.mine ? "Yours" : seat.name ? `${seat.name} has it` : "Taken";

  return page(
    <div className="space-y-6">
      <div>
        <Link to={`/event/${event.id}`} className="mb-2 inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" aria-hidden="true" />Event details</Link>
        <h1 className="font-display text-2xl font-semibold">{group.startedByMe ? "Your seats together" : group.starterName ? `Sit with ${group.starterName}` : "Seats together"}</h1>
        <p className="font-medium">{event.title}</p>
        <p className="text-sm text-muted-foreground">{[formatEventDays(event.startDate, event.endDate), formatPlace(event.venue, event.city)].filter(Boolean).join(" · ")}</p>
      </div>

      {open && (
        <div className="flex items-start gap-3 rounded-xl border bg-muted/40 p-4">
          <Clock className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
          <div>
            <p className="font-semibold">Kept for you until {clock(group.expiresAt)}{left !== null && <span aria-hidden="true" className="font-normal tabular-nums text-muted-foreground"> · {formatCountdown(left)} left</span>}</p>
            <p className="text-sm text-muted-foreground">{group.waitingForFirst ? `Once the first of you has paid, everyone has until ${clock(group.keepUntil)}.` : "After that, seats nobody has paid for go on sale to everyone."}</p>
          </div>
        </div>
      )}
      {group.status === "complete" && <p role="status" className="flex items-start gap-2 rounded-xl border border-success/40 bg-success/10 p-4 font-medium"><CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success-ink" aria-hidden="true" />Everyone has a seat. See you there!</p>}
      {(group.status === "ended" || (group.status === "open" && over)) && (
        <div role="status" className="space-y-3 rounded-xl border border-warning/40 bg-warning/10 p-4">
          <p className="font-medium">These seats are no longer kept. Tickets that were bought stay valid, and the other seats can be bought by anyone.</p>
          <Button asChild><Link to={`/event/${event.id}/tickets`}>Choose seats</Link></Button>
        </div>
      )}
      {group.status === "not_on_sale" && <p role="status" className="rounded-xl border border-warning/40 bg-warning/10 p-4 font-medium">Tickets for this event aren't on sale right now.</p>}

      {open && group.startedByMe && free.length > 0 && (
        <section aria-labelledby="share-link" className="space-y-3 rounded-xl border p-4">
          <h2 id="share-link" className="font-semibold">Send this link to your friends</h2>
          <p className="break-all rounded-md border bg-muted/30 p-2 text-sm">{url}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => void copy()}>{copied ? <Check className="mr-2 h-4 w-4" aria-hidden="true" /> : <Copy className="mr-2 h-4 w-4" aria-hidden="true" />}{copied ? "Copied" : "Copy link"}</Button>
            <Button asChild variant="outline"><a href={`https://wa.me/?text=${encodeURIComponent(`${message}\n${url}`)}`} target="_blank" rel="noopener noreferrer"><MessageCircle className="mr-2 h-4 w-4" aria-hidden="true" />WhatsApp</a></Button>
            {typeof navigator.share === "function" && <Button type="button" variant="outline" onClick={() => void share()}><Share2 className="mr-2 h-4 w-4" aria-hidden="true" />Share</Button>}
          </div>
          <p className="text-sm text-muted-foreground">Anyone with the link can take one of these seats, so share it only with your friends. Don't forget your own seat.</p>
        </section>
      )}

      <section aria-labelledby="the-seats" className="space-y-3">
        <h2 id="the-seats" className="font-semibold">The seats <span className="font-normal text-muted-foreground">({free.length} of {seats.length} available)</span></h2>
        <ul className="divide-y rounded-xl border">
          {units.map((unit) => {
            const [seat] = unit;
            const price = unit.reduce((sum, one) => sum + one.price, 0);
            return (
              <li key={seat.id} className={`flex flex-wrap items-center justify-between gap-3 p-4 min-[360px]:flex-nowrap ${seat.mine ? "bg-primary/5" : ""}`}>
                <div className="min-w-0">
                  <p className="font-medium">{seat.section}, row {seat.row}, seat{unit.length > 1 ? "s" : ""} {unit.map((one) => one.number).join(" and ")}</p>
                  <p className="text-sm text-muted-foreground">{seat.ticketTypeName} · {ticketPrice(price, seat.currency)} · <span className={seat.state === "free" ? "font-medium text-success-ink" : ""}>{status(seat)}</span></p>
                  {unit.length > 1 && <p className="flex items-center gap-1.5 text-sm text-muted-foreground"><Accessibility className="h-4 w-4" aria-hidden="true" />Wheelchair seat with its companion seat, bought together</p>}
                  {unit.some((one) => one.limitedView) && <p className="flex items-center gap-1.5 text-sm font-medium text-warning-ink"><EyeOff className="h-4 w-4" aria-hidden="true" />Limited view of the stage</p>}
                </div>
                {open && seat.state === "free" && <Button asChild className="shrink-0" variant={mine.length > 0 ? "outline" : "default"}><Link to={buy(unit)} aria-label={`Take ${unit.map(shortSeat).join(" and ")}`}>Take this seat</Link></Button>}
              </li>
            );
          })}
        </ul>
        {open && units.filter(([seat]) => seat.state === "free").length > 1 && <Button asChild variant="outline" className="h-auto min-h-11 w-full whitespace-normal"><Link to={buy(free)}>{total > 0 ? `Pay for all ${free.length} available seats, ${ticketPrice(total, free[0].currency)}` : `Take all ${free.length} available seats`}</Link></Button>}
        {mine.length > 0 && <Button asChild className="w-full"><Link to="/my-tickets">See my ticket{mine.length === 1 ? "" : "s"}</Link></Button>}
      </section>

      {mapSeats.length > 0 && (
        <section aria-labelledby="on-the-map" className="space-y-2">
          <h2 id="on-the-map" className="font-semibold">Where they are</h2>
          <HallSketch
            seats={mapSeats} layout={hall!.layout} className="max-h-96" label={`Map of the hall. The seats kept together are ${seatRange(seats)}.`}
            seatClass={(seat) => { const one = kept.get(seat.id); return !one ? "fill-muted-foreground/20 stroke-transparent" : one.mine ? "fill-primary stroke-primary" : one.state === "free" ? "fill-success/40 stroke-success" : "fill-muted-foreground/60 stroke-foreground"; }}
          />
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground" aria-label="Colours on the map">
            <li className="flex items-center gap-2"><span aria-hidden="true" className="h-4 w-4 rounded-sm border border-success bg-success/40" />Available for your group</li>
            <li className="flex items-center gap-2"><span aria-hidden="true" className="h-4 w-4 rounded-sm border border-foreground bg-muted-foreground/60" />A friend has it</li>
            {mine.length > 0 && <li className="flex items-center gap-2"><span aria-hidden="true" className="h-4 w-4 rounded-sm bg-primary" />Yours</li>}
          </ul>
        </section>
      )}

      {open && group.startedByMe && free.length > 0 && <Button type="button" variant="ghost" className="w-full" onClick={() => void giveBack()}>Give back the seats nobody took</Button>}
    </div>,
  );
}
