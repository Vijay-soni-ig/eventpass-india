import { useState } from "react";
import { inApp, siteOrigin } from "@/lib/nativeApp";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useParams } from "react-router-dom";
import { Armchair, ArrowLeft, Calendar, CheckCircle2, ChevronRight, Clock, Download, FileText, Mail, MailCheck, MapPin, Navigation, NotebookPen, QrCode, Video, Wallet } from "lucide-react";
import { toast } from "sonner";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { api, ApiError } from "@/lib/apiClient";
import { startEmailConfirmation } from "@/lib/emailConfirmation";
import { ExpoPassLink } from "@/components/tickets/ExpoPassLink";
import { AddToCalendarMenu } from "@/components/tickets/AddToCalendarMenu";
import { formatEventDays, mapsSearchUrl } from "@/lib/eventDates";
import { MY_TICKET_BADGE, fromEventTicket, ticketShowsQr, todayInIndia, type EventTicketRow } from "@/lib/myTickets";
import { formatPlace } from "@/lib/place";
import TicketSeatMap from "@/components/tickets/TicketSeatMap";
import { TicketHolderEditor } from "@/components/tickets/TicketHolderEditor";
import { TicketTransferDialog } from "@/components/tickets/TicketTransferDialog";
import { formatDateTime } from "@/lib/dateFormat";
import { RefundRequestAction } from "@/components/refunds/RefundRequestAction";

type TicketDetail = EventTicketRow & {
  eventDescription: string | null;
  attendeeEmail: string;
  orderStatus: string;
  orderTotalAmount: string | number;
  currency: string;
  refundPolicy: string | null;
  /** The organizer's cutoff and where it stands for this ticket (server-computed). */
  refundCutoffHours?: number | null;
  refundClosesAt?: string | null;
  refundWindowOpen?: boolean;
  /** This site can make Google Wallet passes (switched on by the server's settings). */
  googleWalletAvailable?: boolean;
  /** Whether the holder can pick another seat now; missing for a ticket without a seat map. */
  seatChange?: { allowed: boolean; message: string | null; closesAt: string | null } | null;
  startTime: string | null;
  endTime: string | null;
  checkedInAt: string | null;
  /** Set while the organizer keeps the QR code back until closer to the event. */
  entryCodeOpensAt?: string | null;
  /** Only for a ticket that still counts, and only on an online or hybrid event. */
  attendanceMode?: string;
  onlineJoinUrl?: string | null;
};
type QrResponse = { qrImage: string; ticketCode: string };

/** "14:30" -> { hour: "2:30", period: "pm" }. Anything that is not HH:MM shows nothing rather than a wrong time. */
function clock(value: string | null | undefined): { hour: string; period: string; minutes: number } | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value ?? "");
  if (!match || Number(match[1]) > 23) return null;
  const h = Number(match[1]);
  return { hour: `${h % 12 === 0 ? 12 : h % 12}:${match[2]}`, period: h >= 12 ? "pm" : "am", minutes: h * 60 + Number(match[2]) };
}

function hoursBetween(start: ReturnType<typeof clock>, end: ReturnType<typeof clock>): string | null {
  if (!start || !end || end.minutes <= start.minutes) return null;
  const hours = Math.round(((end.minutes - start.minutes) / 60) * 10) / 10;
  return `${hours} ${hours === 1 ? "hr" : "hrs"}`;
}

export default function EventTicketDetail() {
  const { ticketId } = useParams();
  const seatChanged = (useLocation().state as { seatChanged?: boolean } | null)?.seatChanged === true;
  const [downloading, setDownloading] = useState(false);
  const [savingToWallet, setSavingToWallet] = useState(false);
  const [emailing, setEmailing] = useState(false);
  const { data, isLoading, isError, error, refetch } = useQuery({ queryKey: ["event-ticket", ticketId], queryFn: () => api.get<{ ticket: TicketDetail }>("/api/event-tickets/" + ticketId), enabled: !!ticketId, retry: (failures, problem) => failures < 3 && !(problem instanceof ApiError && problem.status === 403) });
  const { data: qr, isLoading: isQrLoading, isError: isQrError, refetch: refetchQr } = useQuery({ queryKey: ["event-ticket-qr", ticketId], queryFn: () => api.get<QrResponse>("/api/event-tickets/" + ticketId + "/qr"), enabled: !!ticketId && !!data?.ticket && !data.ticket.entryCodeOpensAt && ticketShowsQr(fromEventTicket(data.ticket, todayInIndia())), retry: false });
  if (isLoading) return <><Header /><div className="container mx-auto max-w-2xl py-10"><Skeleton className="h-96 w-full" /></div><Footer /></>;
  if (error instanceof ApiError && error.body?.code === "EMAIL_NOT_CONFIRMED") return <><Header /><div className="container mx-auto max-w-2xl py-10"><EmptyState icon={MailCheck} title="Confirm your email to see this ticket" description="It was sent to your email address, so we first check that the address is yours." action={<Button onClick={startEmailConfirmation}>Confirm my email</Button>} /><div className="mt-4 text-center"><Link to="/my-tickets" className="inline-flex min-h-11 items-center text-sm text-primary hover:underline md:min-h-0">Back to My tickets</Link></div></div><Footer /></>;
  if (isError || !data?.ticket) return <><Header /><div className="container mx-auto max-w-2xl py-10"><ErrorState title="Ticket unavailable" description="This ticket does not exist or is not available to you." onRetry={() => refetch()} /><div className="mt-4 text-center"><Link to="/my-tickets" className="inline-flex min-h-11 items-center text-sm text-primary hover:underline md:min-h-0">Back to My tickets</Link></div></div><Footer /></>;

  const t = data.ticket;
  const row = fromEventTicket(t, todayInIndia());
  const badge = MY_TICKET_BADGE[row.status];
  const when = formatEventDays(t.visitDate ?? t.eventStartDate, t.visitDate ?? t.eventEndDate);
  const location = formatPlace(t.venue, t.city);
  const calendarEvent = {
    id: t.id,
    title: t.eventTitle,
    venue: t.venue,
    city: t.city,
    startDate: t.visitDate ?? t.eventStartDate,
    endDate: t.visitDate ?? t.eventEndDate,
    url: `${siteOrigin()}/my-tickets/event/${t.id}`,
  };
  const isUpcoming = row.bucket === "upcoming";

  const start = clock(t.startTime);
  const end = clock(t.endTime);
  const duration = hoursBetween(start, end);
  const isRefunding = row.status === "refunding";
  const isActive = t.status === "ACTIVE" && !isRefunding;
  const canAskRefund = isActive && isUpcoming && !t.checkedInAt && Number(t.orderTotalAmount) > 0 && t.orderStatus === "PAID" && t.refundWindowOpen !== false;
  // A checked-in ticket keeps its code until the event is over: it gets back in on later days, and exhibitors scan it.
  const codeOpensAt = t.entryCodeOpensAt ?? null;
  const showsQr = ticketShowsQr(row) && !codeOpensAt;
  const checkedInAt = t.checkedInAt ? new Date(t.checkedInAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true }) : null;

  const emailAgain = async () => {
    setEmailing(true);
    try {
      await api.post("/api/event-tickets/" + t.id + "/resend");
      toast.success("We've emailed your ticket.");
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Couldn't send the ticket. Please try again.");
    } finally {
      setEmailing(false);
    }
  };

  // Google's save page adds the pass on a phone, or asks which account to save it to on a computer.
  const saveToGoogleWallet = async () => {
    setSavingToWallet(true);
    try {
      const { url } = await api.get<{ url: string }>("/api/event-tickets/" + t.id + "/google-wallet");
      window.location.assign(url);
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Couldn't add the ticket to Google Wallet. Please try again.");
      setSavingToWallet(false);
    }
  };

  const downloadPdf = async () => {
    setDownloading(true);
    try {
      const blob = await api.download("/api/event-tickets/" + t.id + "/pdf");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `ticket-${t.ticketCode}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Couldn't download the ticket. Please try again.");
    } finally {
      setDownloading(false);
    }
  };

  return <div className="min-h-screen bg-background"><Header /><main className="container mx-auto max-w-md py-8">
    <Link to="/my-tickets" className="mb-2 inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground print:hidden md:mb-6 md:min-h-0"><ArrowLeft className="h-4 w-4" />Back to My tickets</Link>

    {seatChanged && <p role="status" className="mb-4 flex items-start gap-2 rounded-xl border border-success/40 bg-success/10 p-4 text-sm print:hidden"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success-ink" aria-hidden="true" /><span><span className="font-medium">Your seat is changed.</span> Your QR code is the same. If you saved or printed this ticket before, download it again so it shows the new seat.</span></p>}

    {/* The pass: a coloured header, the details, a tear line with notches, then the QR code. */}
    <article className="overflow-hidden rounded-3xl border border-border bg-card shadow-md">
      <div className="gradient-hero relative overflow-hidden px-6 pb-12 pt-6 text-on-brand">
        <span aria-hidden="true" className="absolute -right-8 top-20 h-16 w-16 rotate-[30deg] bg-white/10 [clip-path:polygon(0_0,100%_0,50%_100%)]" />
        <div className="relative flex items-center justify-between gap-3">
          <span className="font-display text-sm font-semibold">ExhibitTix</span>
          {/* On its own light ground: the badge colours are made for one, not for the dark cover. */}
          <span className="inline-flex rounded-full bg-card"><StatusBadge status={badge.status} label={badge.label} /></span>
        </div>
        <p className="relative mt-5 text-xs font-semibold uppercase tracking-wider text-on-brand/85">Entry pass · {t.ticketTypeName}</p>
        {t.seatLabel && <p className="relative mt-1 text-sm font-semibold text-on-brand">Seat: {t.seatLabel}</p>}
        <h1 className="relative mt-1 max-w-[16rem] font-display text-2xl font-semibold leading-tight">{t.eventTitle}</h1>
      </div>

      <div className="relative -mt-6 rounded-t-3xl bg-card px-6 pt-6">
        {(start || end) && (
          <div className="flex items-center justify-between gap-3">
            <div><p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Doors open</p><p className="font-display text-3xl font-semibold leading-none">{start ? start.hour : "-"}<span className="ml-1 text-xs font-normal text-muted-foreground">{start?.period}</span></p></div>
            <div className="flex flex-1 items-center gap-2" aria-hidden="true"><span className="flex-1 border-t-2 border-dashed border-border" />{duration && <span className="text-xs font-semibold text-muted-foreground">{duration}</span>}<span className="flex-1 border-t-2 border-dashed border-border" /></div>
            <div className="text-right"><p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Closes</p><p className="font-display text-3xl font-semibold leading-none">{end ? end.hour : "-"}<span className="ml-1 text-xs font-normal text-muted-foreground">{end?.period}</span></p></div>
          </div>
        )}
        <div className="mt-5 grid gap-4 text-sm">
          <TicketHolderEditor ticketId={t.id} name={t.attendeeName} email={t.attendeeEmail} canEdit={isActive && isUpcoming} />
          <div className="flex gap-2"><Calendar className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" /><div><p className="text-xs text-muted-foreground">{t.visitDate ? "Visit date" : "Date"}</p><p className="font-medium">{when}</p>{!t.visitDate && t.eventEndDate && t.eventEndDate.slice(0, 10) !== t.eventStartDate?.slice(0, 10) && <p className="text-xs text-muted-foreground">Works once on each day. Keep it for the next day.</p>}</div></div>
          <div className="flex gap-2"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" /><div><p className="text-xs text-muted-foreground">Venue</p><p className="font-medium">{location || "To be announced"}</p></div></div>
        </div>
      </div>

      <div className="relative mt-6 border-t-2 border-dashed border-border" aria-hidden="true">
        <span className="absolute -left-3 -top-3 h-6 w-6 rounded-full bg-background" />
        <span className="absolute -right-3 -top-3 h-6 w-6 rounded-full bg-background" />
      </div>

      <div className="flex flex-col items-center px-6 pb-6 pt-6 text-center">
        <div className="relative">
          <div className={"flex h-52 w-52 items-center justify-center overflow-hidden rounded-2xl border-2 border-foreground bg-white p-2 " + (showsQr || codeOpensAt ? "" : "opacity-50")}>
            {codeOpensAt ? <div className="px-4 text-center text-sm text-black"><Clock className="mx-auto mb-2 h-8 w-8" aria-hidden="true" />Your QR code appears here<span className="block font-semibold">{formatDateTime(codeOpensAt)}</span></div> : !showsQr ? <QrCode className="h-20 w-20 text-muted-foreground" aria-hidden="true" /> : qr?.qrImage ? <img src={qr.qrImage} alt={"QR code for " + t.eventTitle + ", ticket " + t.ticketCode} className="h-full w-full object-contain" /> : isQrLoading ? <div role="status" className="px-4 text-sm text-muted-foreground">Loading QR code…</div> : <div className="flex flex-col items-center gap-3 px-4" role="alert"><p className="text-center text-sm text-muted-foreground">{isQrError ? "QR code couldn’t be loaded." : "QR code is unavailable."} Please try again.</p><Button type="button" variant="outline" size="sm" onClick={() => void refetchQr()}>Retry QR code</Button></div>}
          </div>
          {t.status === "USED" && !showsQr && <div className="pointer-events-none absolute inset-0 flex items-center justify-center"><div className="-rotate-12 rounded-xl border-2 border-success-ink bg-card/95 px-4 py-2 text-success-ink"><p className="flex items-center gap-1.5 text-base font-bold uppercase tracking-wider"><CheckCircle2 className="h-5 w-5" aria-hidden="true" />Checked in</p>{checkedInAt && <p className="text-xs font-medium">{checkedInAt}</p>}</div></div>}
        </div>
        <p className="mt-3 font-mono text-base font-bold tracking-widest">{t.ticketCode}</p>
        {codeOpensAt && <p className="mt-1 text-xs text-muted-foreground">Your ticket is confirmed. The organizer shows the codes close to the event, so nobody can sell a copy.</p>}
        {isActive && !codeOpensAt && <p className="mt-1 text-xs text-muted-foreground">Show this QR code at the event entrance. {inApp ? "It is saved on this phone, so it also opens without internet." : "Save it before you go in case the venue has no signal."}</p>}
        {t.status === "USED" && showsQr && <p className="mt-1 flex items-center justify-center gap-1.5 text-xs font-medium text-success-ink"><CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />Checked in{checkedInAt ? ` at ${checkedInAt}` : ""}. Keep this code: exhibitors scan it, and a ticket for several days gets you back in each day.</p>}
        {t.status === "USED" && !showsQr && <p className="mt-1 text-xs text-muted-foreground">This ticket has been checked in. Welcome in.</p>}
        {isRefunding && <p className="mt-1 text-xs text-muted-foreground" role="status">Your refund is approved and on its way to the account you paid from. This ticket can no longer be used for entry.</p>}
        {(t.status === "CANCELLED" || t.status === "REFUNDED") && <p className="mt-1 text-xs text-muted-foreground">This ticket can no longer be used for entry.</p>}
      </div>
    </article>

    <div className="mt-6 space-y-5">
      {showsQr && <ExpoPassLink eventId={t.eventId} />}
      {(isActive || t.status === "USED") && (
        <Link to={`/my-expo/${t.eventId}`} className="flex min-h-16 items-center gap-3 rounded-xl border border-border bg-card p-4 hover:bg-muted/50 print:hidden">
          <NotebookPen className="h-6 w-6 shrink-0 text-primary" aria-hidden="true" />
          <span className="min-w-0 flex-1"><span className="block font-medium">My expo record</span><span className="block text-sm text-muted-foreground">Stalls you visited, with your notes and photos</span></span>
          <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </Link>
      )}
      {t.seatLabel && (isActive || t.status === "USED") && <TicketSeatMap ticketId={t.id} />}
      {isUpcoming && (
        <div className="grid grid-cols-2 gap-2 print:hidden [&>*]:w-full [&>*]:px-2">
          {showsQr && t.onlineJoinUrl && <Button asChild className="col-span-2"><a href={t.onlineJoinUrl} target="_blank" rel="noopener noreferrer"><Video className="mr-2 h-4 w-4" aria-hidden="true" />Join online</a></Button>}
          {showsQr && <Button type="button" variant={t.onlineJoinUrl ? "outline" : "default"} className="col-span-2" onClick={() => void downloadPdf()} disabled={downloading}><Download className="mr-2 h-4 w-4" aria-hidden="true" />{downloading ? "Preparing PDF…" : "Download PDF"}</Button>}
          {showsQr && t.googleWalletAvailable && <Button type="button" variant="outline" className="col-span-2" onClick={() => void saveToGoogleWallet()} disabled={savingToWallet}><Wallet className="mr-2 h-4 w-4" aria-hidden="true" />{savingToWallet ? "Opening Google Wallet…" : "Add to Google Wallet"}</Button>}
          {showsQr && <Button type="button" variant="outline" disabled={emailing} onClick={() => void emailAgain()}><Mail className="mr-2 h-4 w-4" aria-hidden="true" />{emailing ? "Sending…" : "Email ticket"}</Button>}
          {isActive && <TicketTransferDialog ticketId={t.id} eventTitle={t.eventTitle} />}
          {t.seatChange?.allowed && <Button asChild variant="outline"><Link to={`/my-tickets/event/${t.id}/seat`}><Armchair className="mr-2 h-4 w-4" aria-hidden="true" />{t.seatLabel ? "Change my seat" : "Choose my seat"}</Link></Button>}
          <AddToCalendarMenu event={calendarEvent} />
          {location && <Button asChild variant="outline"><a href={mapsSearchUrl(location)} target="_blank" rel="noopener noreferrer"><Navigation className="mr-2 h-4 w-4" aria-hidden="true" />Get directions</a></Button>}
        </div>
      )}

      {/* The invoice is wanted after the event too, so it is not tied to the upcoming-only actions. */}
      {Number(t.orderTotalAmount) > 0 && t.orderStatus !== "PAYMENT_PENDING" && (
        <div className="print:hidden">
          <Button asChild variant="outline"><Link to={`/my-tickets/orders/${t.orderId}/invoice`}><FileText className="mr-2 h-4 w-4" aria-hidden="true" />Invoice</Link></Button>
        </div>
      )}

      <div className="space-y-2 border-t border-border pt-5 text-sm print:hidden">
        <h2 className="font-semibold">Changes and refunds</h2>
        <p className="whitespace-pre-line text-muted-foreground">{t.refundPolicy?.trim() || (canAskRefund ? "The organizer hasn't written a refund policy for this event. You can still ask them for your money back." : "The organizer hasn't written a refund policy for this event. If you have a question, contact us and we'll help you reach them.")}</p>
        {isActive && isUpcoming && t.seatChange && (t.seatChange.allowed ? t.seatChange.closesAt : t.seatChange.message) && <p className="text-muted-foreground" role="note">{t.seatChange.allowed ? `You can change your seat until ${formatDateTime(t.seatChange.closesAt)}.` : t.seatChange.message}</p>}
        {t.refundClosesAt && <p className="text-muted-foreground" role="note">{t.refundWindowOpen === false ? `Refund requests closed on ${formatDateTime(t.refundClosesAt)}.` : `Refund requests close on ${formatDateTime(t.refundClosesAt)}.`}</p>}
        {canAskRefund && <RefundRequestAction eventTicketId={t.id} eventTitle={t.eventTitle} />}
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <Link to={`/event/${t.eventId}`} className="inline-flex min-h-11 items-center text-primary hover:underline md:min-h-0">Event details</Link>
          <Link to="/refund-policy" className="inline-flex min-h-11 items-center text-primary hover:underline md:min-h-0">ExhibitTix refund policy</Link>
          <Link to="/contact" className="inline-flex min-h-11 items-center text-primary hover:underline md:min-h-0">Contact support</Link>
        </div>
      </div>
    </div>
  </main><Footer /></div>;
}
