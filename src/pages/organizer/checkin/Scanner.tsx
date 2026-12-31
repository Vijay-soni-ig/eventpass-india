import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertCircle, Armchair, BarChart3, CheckCircle2, Clock3, Printer, QrCode, Search, UserRound, XCircle } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/apiClient";
import { QRCodeScanner } from "@/components/exhibitor/scanner/QRCodeScanner";
import { OnlineStatus } from "@/components/organizer/OnlineStatus";
import { useAllEvents } from "@/hooks/useEvents";
import {
  useEventCheckInZones,
  useEventTicketCheckInLookup,
  useUniversalEventTicketCheckIn,
  useUniversalEventTicketCheckInSummary,
  type UniversalCheckInInput,
} from "@/hooks/organizer/useUniversalCheckIn";
import { useLiveHallState } from "@/hooks/organizer/useLiveHall";
import { CHECK_IN_EVENT_KEY, defaultCheckInEventId, scanResultTone, type CheckInScanState } from "@/lib/checkInEvent";
import { StatusBadge } from "@/components/ui/status-badge";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import TicketZonesCard from "@/components/organizer/TicketZonesCard";
import BadgeDeskCard from "@/components/organizer/BadgeDeskCard";
import BadgePrintCard from "@/components/organizer/BadgePrintCard";
import { formatEventDays } from "@/lib/eventDates";
import { badgePdfPath, printBadgePdf, readAutoBadge, saveAutoBadge } from "@/lib/badgePrint";

/**
 * One check-in scanner for every ticket an organizer issues: "ETX1.…" signed payloads, and the bare UUID on an
 * older exhibition ticket (converted into an Event ticket, see server/src/lib/legacyTicketConversion.ts), both go to
 * /api/event-ticket-check-ins. The server rejects duplicate scans and audits every check-in.
 */
type ScanState = CheckInScanState;

interface ScanResult {
  state: ScanState;
  title: string;
  message: string;
  ticketId?: string;
  attendeeName?: string | null;
  attendeeEmail?: string | null;
  ticketCode?: string;
  ticketTypeName?: string | null;
  seatLabel?: string | null;
  /** An exhibitor's entry pass, not a visitor's ticket. */
  exhibitor?: { businessName: string | null; stall: string };
  /** Let in, but something staff should look at first: shown in the warning colour. */
  caution?: boolean;
  timestamp: Date;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A whole scanned code pasted or typed in, rather than a search for a name or ticket code. */
const isExhibitorPass = (value: string) => value.startsWith("EXH1.");
const isScannableCode = (value: string) => value.startsWith("ETX1.") || isExhibitorPass(value) || UUID.test(value);

const LOOKUP_STATUS: Record<string, { badge: string; label: string }> = {
  ACTIVE: { badge: "active", label: "Not checked in" },
  USED: { badge: "checked_in", label: "Checked in" },
  CANCELLED: { badge: "cancelled", label: "Cancelled" },
  REFUNDED: { badge: "refunded", label: "Refunded" },
};

function resultIcon(state: ScanState, size = "h-12 w-12") {
  if (state === "success") return <CheckCircle2 className={`${size} text-success-ink`} />;
  if (state === "duplicate") return <AlertCircle className={`${size} text-warning-ink`} />;
  if (state === "queued") return <Clock3 className={`${size} text-warning-ink`} />;
  return <XCircle className={`${size} text-destructive`} />;
}

export default function OrganizerScanner() {
  const { user } = useAuth();
  const { data, isLoading, isError, refetch } = useAllEvents({ status: "PUBLISHED", archived: false });
  const publishedEvents = useMemo(() => data?.events ?? [], [data]);
  // Only events whose Check-in module is on can accept scans.
  const events = useMemo(
    () => publishedEvents.filter((event) => event.moduleEnablements?.some((module) => module.moduleType === "CHECK_IN" && module.enabled) ?? true),
    [publishedEvents],
  );
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedEventId, setSelectedEventIdState] = useState("");
  const [lookupInput, setLookupInput] = useState("");
  const [lookupQuery, setLookupQuery] = useState("");
  const [lastResult, setLastResult] = useState<ScanResult | null>(null);
  const [recent, setRecent] = useState<ScanResult[]>([]);
  const [processing, setProcessing] = useState(false);
  const [autoBadge, setAutoBadge] = useState(readAutoBadge);
  const [printingBadge, setPrintingBadge] = useState(false);
  const checkIn = useUniversalEventTicketCheckIn();
  const { data: summary } = useUniversalEventTicketCheckInSummary(selectedEventId);
  const hasSeats = Boolean(useLiveHallState(selectedEventId).data?.states);
  const lookup = useEventTicketCheckInLookup(selectedEventId, lookupQuery);
  // When an event's tickets are limited to areas (a concert hall, an expo ground), each scan names its entrance.
  const { data: zones = [] } = useEventCheckInZones(selectedEventId);
  const [chosenZone, setChosenZone] = useState("");
  const zoneKey = `etx-checkin-zone:${selectedEventId}`;
  useEffect(() => {
    let remembered = "";
    try { remembered = localStorage.getItem(zoneKey) ?? ""; } catch { /* storage unavailable */ }
    setChosenZone(remembered);
  }, [zoneKey]);
  const activeZone = zones.length === 0 ? undefined : zones.includes(chosenZone) ? chosenZone : zones[0];
  const chooseZone = (zone: string) => {
    setChosenZone(zone);
    try { localStorage.setItem(zoneKey, zone); } catch { /* storage unavailable */ }
  };

  // Open on the right event without asking: the link, this device's last one, or today's.
  useEffect(() => {
    if (selectedEventId || events.length === 0) return;
    let remembered: string | null = null;
    try { remembered = localStorage.getItem(CHECK_IN_EVENT_KEY); } catch { /* storage unavailable */ }
    setSelectedEventIdState(defaultCheckInEventId(events, { requested: searchParams.get("eventId"), remembered, today: new Date().toISOString() }));
  }, [events, searchParams, selectedEventId]);

  const setSelectedEventId = (id: string) => {
    setSelectedEventIdState(id);
    setLookupInput("");
    setLookupQuery("");
    try { localStorage.setItem(CHECK_IN_EVENT_KEY, id); } catch { /* storage unavailable */ }
    setSearchParams((current) => { current.set("eventId", id); return current; }, { replace: true });
  };

  // Search once typing pauses; a whole scanned code is checked in directly instead.
  useEffect(() => {
    const value = lookupInput.trim();
    const timer = window.setTimeout(() => setLookupQuery(isScannableCode(value) ? "" : value), 300);
    return () => window.clearTimeout(timer);
  }, [lookupInput]);
  const selectedEvent = useMemo(() => events.find((event) => event.id === selectedEventId), [events, selectedEventId]);
  const linkedExhibitionId = selectedEvent?.exhibition?.id ?? "";

  const record = useCallback((result: ScanResult) => {
    setLastResult(result);
    setRecent((items) => [result, ...items].slice(0, 10));
  }, []);

  const printBadge = useCallback(async (eventId: string, ticketId: string) => {
    setPrintingBadge(true);
    try {
      await printBadgePdf(badgePdfPath(eventId, { ticketId, layout: "label" }));
    } catch (error) {
      toast.error("Couldn't print the badge", { description: error instanceof ApiError ? error.message : "Please try again." });
    } finally {
      setPrintingBadge(false);
    }
  }, []);

  const changeAutoBadge = (on: boolean) => {
    setAutoBadge(on);
    saveAutoBadge(on);
  };

  const processUniversal = useCallback(
    async (input: UniversalCheckInInput) => {
      setProcessing(true);
      try {
        const response = await checkIn.mutateAsync(input);
        record({
          state: "success",
          title: response.ticketIsForDay ? "Ticket is for another day" : "Checked in",
          caution: !!response.ticketIsForDay,
          ticketId: response.ticket.id,
          attendeeName: response.ticket.attendeeName,
          attendeeEmail: response.ticket.attendeeEmail,
          ticketCode: response.ticket.ticketCode,
          seatLabel: response.ticket.seatLabel,
          message: response.ticketIsForDay ? `It was bought for ${formatEventDays(response.ticketIsForDay)}, not today. It is checked in; you decide if they may enter.` : "Let them in.",
          timestamp: new Date(),
        });
        if (autoBadge) void printBadge(response.ticket.eventId, response.ticket.id);
      } catch (error) {
        const apiError = error instanceof ApiError ? error : null;
        const duplicate = apiError?.status === 409 && apiError.message.toLowerCase().includes("already");
        const state: ScanState = duplicate ? "duplicate" : apiError ? "rejected" : "error";
        const firstScan = (apiError?.body?.lastCheckIn as { scannedAt?: string } | null | undefined)?.scannedAt;
        const message = duplicate && firstScan && apiError?.body?.code !== "USED_ON_OTHER_DAY"
          ? `This ticket was already checked in at ${new Date(firstScan).toLocaleTimeString("en-IN")}${new Date(firstScan).toDateString() === new Date().toDateString() ? "" : ` on ${new Date(firstScan).toLocaleDateString("en-IN")}`}.`
          : apiError?.message ?? "No answer came back. Check the internet, then show the ticket again.";
        record({ state, title: duplicate ? "Already checked in" : "Not let in", message, timestamp: new Date() });
      } finally {
        setProcessing(false);
      }
    },
    [autoBadge, checkIn, printBadge, record],
  );

  /** Exhibitors go in and out while they set up and run their stall, so their pass opens the door every time. */
  const processExhibitorPass = useCallback(async (code: string, eventId: string) => {
    setProcessing(true);
    try {
      const { valid, pass } = await api.get<{ valid: boolean; pass: { businessName: string | null; stall: { code: string } } }>(
        `/api/bookings/stalls/pass/${encodeURIComponent(code)}?eventId=${encodeURIComponent(eventId)}`,
      );
      const exhibitor = { businessName: pass.businessName, stall: pass.stall.code };
      if (valid) record({ state: "success", title: "Exhibitor, let them in", message: "Their stall is paid.", exhibitor, timestamp: new Date() });
      else record({ state: "rejected", title: "Exhibitor pass not valid", message: `Stall ${pass.stall.code} isn't paid, or it was refunded.`, exhibitor, timestamp: new Date() });
    } catch (error) {
      const apiError = error instanceof ApiError ? error : null;
      const message = apiError?.status === 404 ? "This exhibitor pass isn't known here." : apiError?.message ?? "No answer came back. Check the internet, then show the ticket again.";
      record({ state: apiError ? "rejected" : "error", title: "Not let in", message, timestamp: new Date() });
    } finally {
      setProcessing(false);
    }
  }, [record]);

  const processScan = useCallback(
    async (raw: string) => {
      const code = raw.trim();
      if (processing || !code || !selectedEventId) return;
      if (isExhibitorPass(code)) return processExhibitorPass(code, selectedEventId);
      await processUniversal({ qrPayload: code, eventId: selectedEventId, ...(activeZone ? { zone: activeZone } : {}) });
    },
    [activeZone, processExhibitorPass, processUniversal, processing, selectedEventId],
  );

  const manualSubmit = () => {
    const value = lookupInput.trim();
    if (!value || !isScannableCode(value)) return;
    setLookupInput("");
    setLookupQuery("");
    void processScan(value);
  };

  const checkInFound = async (ticket: { id: string }) => {
    if (processing || !selectedEventId) return;
    await processUniversal({ ticketId: ticket.id, eventId: selectedEventId, ...(activeZone ? { zone: activeZone } : {}) });
    void lookup.refetch();
  };

  const sessionSuccess = recent.filter((r) => r.state === "success").length;
  const sessionDuplicates = recent.filter((r) => r.state === "duplicate").length;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Check-in"
        description="Pick the event, then scan tickets at the entrance."
        actions={
          <>
            {hasSeats && <Button asChild variant="outline"><Link to={`/organizer/checkin/hall?eventId=${selectedEventId}`}><Armchair className="mr-2 h-4 w-4" aria-hidden="true" />See the hall fill up</Link></Button>}
            <OnlineStatus />
          </>
        }
      />

      <div className="rounded-xl border border-border bg-card p-5">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <label htmlFor="checkin-event" className="text-sm font-medium">
            Event
          </label>
          {selectedEvent && <span className="text-xs text-muted-foreground">Only tickets for this event will be accepted.</span>}
        </div>
        <Select value={selectedEventId} onValueChange={setSelectedEventId}>
          <SelectTrigger id="checkin-event" aria-label="Event" className="w-full sm:max-w-xl">
            <SelectValue placeholder={isLoading ? "Loading events..." : "Select an event before scanning"} />
          </SelectTrigger>
          <SelectContent>
            {events.map((event) => (
              <SelectItem key={event.id} value={event.id}>
                {event.title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {zones.length > 0 && (
          <div className="mt-4 grid gap-2 sm:max-w-xl">
            <label htmlFor="checkin-zone" className="text-sm font-medium">Entrance you are scanning at</label>
            <Select value={activeZone} onValueChange={chooseZone}>
              <SelectTrigger id="checkin-zone" aria-label="Entrance"><SelectValue /></SelectTrigger>
              <SelectContent>{zones.map((zone) => <SelectItem key={zone} value={zone}>{zone}</SelectItem>)}</SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">Tickets that don't include this area are turned away. Each ticket gets in once a day per area.</p>
          </div>
        )}
        {isError && (
          <div className="mt-3 flex items-center gap-2 text-sm text-destructive">
            <XCircle className="h-4 w-4" />
            Could not load events.{" "}
            <Button variant="link" className="h-auto p-0" onClick={() => refetch()}>
              Retry
            </Button>
          </div>
        )}
        {!isLoading && !isError && events.length === 0 && (
          <p className="mt-3 text-sm text-muted-foreground">
            {publishedEvents.length === 0
              ? "You have no published events yet. Publish an event to start checking people in."
              : "None of your published events has Check-in turned on. Turn on Check-in in an event's settings to scan tickets for it."}
          </p>
        )}
      </div>

      {/* The camera comes first on a phone: the counts move below it. */}
      {selectedEventId && summary && (
        <div className="grid grid-cols-2 gap-3 max-lg:order-last lg:grid-cols-4" aria-label="Check-in summary">
          <div className="rounded-xl border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground">Valid tickets</p>
            <p className="mt-1 text-2xl font-semibold">{summary.counts.active + summary.counts.used}</p>
            {summary.counts.cancelled + summary.counts.refunded > 0 && (
              <p className="text-xs text-muted-foreground">{summary.counts.cancelled + summary.counts.refunded} cancelled or refunded</p>
            )}
          </div>
          <div className="rounded-xl border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground">Checked in</p>
            <p className="mt-1 text-2xl font-semibold">{summary.counts.used}</p>
          </div>
          <div className="rounded-xl border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground">Not yet arrived</p>
            <p className="mt-1 text-2xl font-semibold">{summary.counts.active}</p>
          </div>
          <div className="rounded-xl border border-border bg-card p-4">
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              <BarChart3 className="h-3.5 w-3.5" />
              Check-in rate
            </p>
            <p className="mt-1 text-2xl font-semibold">{Math.round(summary.counts.checkInRate)}%</p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="min-w-0 rounded-xl border border-border bg-card p-5 max-lg:order-2">
          <Tabs defaultValue="camera">
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="camera">
                <QrCode className="mr-2 h-4 w-4" />
                Camera
              </TabsTrigger>
              <TabsTrigger value="manual">
                <Search className="mr-2 h-4 w-4" />
                Find a ticket
              </TabsTrigger>
            </TabsList>
            <TabsContent value="camera" className="mt-4">
              {!selectedEventId ? (
                <div className="flex aspect-square flex-col items-center justify-center rounded-lg bg-secondary p-6 text-center">
                  <QrCode className="mb-3 h-12 w-12 text-muted-foreground" />
                  <p className="font-medium">Select an event first</p>
                  <p className="mt-1 text-sm text-muted-foreground">This prevents scanning a ticket into the wrong event.</p>
                </div>
              ) : (
                <QRCodeScanner onScan={(code) => void processScan(code)} isActive busy={processing} />
              )}
            </TabsContent>
            <TabsContent value="manual" className="mt-4 space-y-3">
              <div>
                <label htmlFor="checkin-lookup" className="text-sm font-medium">Ticket code, name or email</label>
                <div className="relative mt-1.5">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <Input
                    id="checkin-lookup"
                    className="pl-9"
                    value={lookupInput}
                    disabled={!selectedEventId}
                    onChange={(event) => setLookupInput(event.target.value)}
                    onKeyDown={(event) => { if (event.key === "Enter") manualSubmit(); }}
                    placeholder={selectedEventId ? "e.g. ETX-F1A4FCCF1D or Asha" : "Select an event first"}
                  />
                </div>
                <p className="mt-1.5 text-xs text-muted-foreground">For someone without their QR code.</p>
              </div>
              {isScannableCode(lookupInput.trim()) ? (
                <Button className="w-full" disabled={!selectedEventId || processing} onClick={manualSubmit}>Check in this code</Button>
              ) : lookupQuery.length < 2 ? null : lookup.isLoading ? (
                <p className="text-sm text-muted-foreground">Searching…</p>
              ) : lookup.isError ? (
                <p className="text-sm text-destructive" role="alert">{lookup.error instanceof ApiError ? lookup.error.message : "Couldn't search tickets."}</p>
              ) : !lookup.data?.tickets.length ? (
                <p className="text-sm text-muted-foreground">No ticket for this event matches “{lookupQuery}”.</p>
              ) : (
                <ul className="divide-y divide-border rounded-lg border border-border" aria-label="Matching tickets">
                  {lookup.data.tickets.map((ticket) => {
                    const status = LOOKUP_STATUS[ticket.status] ?? { badge: "inactive", label: ticket.status };
                    return (
                      <li key={ticket.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                        <div className="min-w-0">
                          <p className="truncate font-medium">{ticket.attendeeName}</p>
                          <p className="truncate text-xs text-muted-foreground">{ticket.attendeeEmail}</p>
                          <p className="text-xs text-muted-foreground"><span className="font-mono">{ticket.ticketCode}</span> · {ticket.ticketTypeName}{ticket.seatLabel ? ` · ${ticket.seatLabel}` : ""}</p>
                        </div>
                        <div className="flex items-center gap-2">
                        {(ticket.status === "ACTIVE" || ticket.status === "USED") && (
                          <Button size="icon" variant="ghost" disabled={printingBadge} onClick={() => void printBadge(selectedEventId, ticket.id)} aria-label={`Print the badge of ${ticket.attendeeName}`}>
                            <Printer className="h-4 w-4" aria-hidden="true" />
                          </Button>
                        )}
                        {ticket.status === "ACTIVE" ? (
                          <Button size="sm" disabled={processing} onClick={() => void checkInFound(ticket)} aria-label={`Check in ${ticket.attendeeName}`}>
                            <CheckCircle2 className="mr-1.5 h-4 w-4" />Check in
                          </Button>
                        ) : (
                          <div className="text-right">
                            <StatusBadge status={status.badge} label={status.label} />
                            {ticket.checkedInAt && <p className="mt-1 text-xs text-muted-foreground">{new Date(ticket.checkedInAt).toLocaleTimeString("en-IN")}</p>}
                          </div>
                        )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </TabsContent>
          </Tabs>
        </div>

        {/* On a phone the answer comes above the camera, where staff look, and the list of scans below it. */}
        <div className="contents lg:block lg:min-w-0 lg:space-y-6">
          {lastResult ? (
            <div className={cn("min-w-0 rounded-xl border-2 p-4 max-lg:order-1 sm:p-6", scanResultTone(lastResult.caution ? "duplicate" : lastResult.state))} role="status" aria-live="polite">
              <div className="flex items-center gap-4">
                {resultIcon(lastResult.caution ? "duplicate" : lastResult.state, "h-12 w-12 shrink-0")}
                <div className="min-w-0">
                  <h2 className="text-lg font-semibold">{lastResult.title}</h2>
                  <p className="text-sm text-muted-foreground">{lastResult.message}</p>
                </div>
              </div>
              {lastResult.exhibitor && (
                <p className="mt-4 rounded-lg bg-secondary p-4 font-medium">
                  {lastResult.exhibitor.businessName ?? "Exhibitor"} <span className="font-normal text-muted-foreground">· Stall {lastResult.exhibitor.stall}</span>
                </p>
              )}
              {(lastResult.attendeeName || lastResult.ticketCode) && (
                <div className="mt-5 grid gap-3 rounded-lg bg-secondary p-4 sm:grid-cols-2">
                  {lastResult.attendeeName && (
                    <div className="flex gap-2">
                      <UserRound className="mt-0.5 h-4 w-4 text-muted-foreground" />
                      <div>
                        <p className="text-xs text-muted-foreground">Attendee</p>
                        <p className="font-medium">{lastResult.attendeeName}</p>
                        {lastResult.ticketTypeName && <p className="text-xs text-muted-foreground">{lastResult.ticketTypeName}</p>}
                        {lastResult.seatLabel && <p className="text-sm font-semibold">Seat: {lastResult.seatLabel}</p>}
                      </div>
                    </div>
                  )}
                  {lastResult.ticketCode && lastResult.state === "success" && (
                    <div>
                      <p className="text-xs text-muted-foreground">Ticket</p>
                      <p className="font-mono text-sm">{lastResult.ticketCode}</p>
                    </div>
                  )}
                </div>
              )}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <p className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Clock3 className="h-3.5 w-3.5" />
                  {lastResult.timestamp.toLocaleTimeString("en-IN")}
                </p>
                {lastResult.state === "success" && lastResult.ticketId && selectedEventId && (
                  <Button size="sm" variant="outline" disabled={printingBadge} onClick={() => void printBadge(selectedEventId, lastResult.ticketId!)}>
                    <Printer className="mr-1.5 h-4 w-4" />
                    {printingBadge ? "Preparing..." : "Print badge"}
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-border p-10 text-center text-muted-foreground max-lg:hidden">
              <QrCode className="mx-auto mb-3 h-10 w-10 opacity-40" />
              <p>No scan yet</p>
              <p className="text-sm">Scan a ticket to see the result.</p>
            </div>
          )}

          <div className="min-w-0 rounded-xl border border-border bg-card max-lg:order-3">
            <div className="flex items-center justify-between border-b border-border p-4">
              <div>
                <h2 className="font-semibold">Recent scans</h2>
                <p className="text-xs text-muted-foreground">
                  This device: {sessionSuccess} checked in, {sessionDuplicates} duplicate{sessionDuplicates === 1 ? "" : "s"}
                </p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setRecent([])} disabled={!recent.length}>
                Clear
              </Button>
            </div>
            <div className="max-h-72 divide-y divide-border overflow-y-auto">
              {recent.length ? (
                recent.map((scan, index) => (
                  <div key={`${scan.timestamp.getTime()}-${index}`} className="flex items-center justify-between gap-3 p-3">
                    <div className="flex min-w-0 items-center gap-3">
                      {resultIcon(scan.state, "h-5 w-5 shrink-0")}
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{scan.attendeeName || scan.exhibitor?.businessName || scan.title}</p>
                        <p className="truncate text-xs text-muted-foreground">{scan.ticketCode || (scan.exhibitor && `Exhibitor, stall ${scan.exhibitor.stall}`) || scan.message}</p>
                      </div>
                    </div>
                    <span className="shrink-0 text-xs text-muted-foreground">{scan.timestamp.toLocaleTimeString("en-IN")}</span>
                  </div>
                ))
              ) : summary?.recentScans?.length ? (
                summary.recentScans.map((scan) => (
                  <div key={scan.id} className="flex items-center justify-between gap-3 p-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <CheckCircle2 className="h-5 w-5 shrink-0 text-success-ink" />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{scan.eventTicket.attendeeName}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          {scan.eventTicket.eventTicketType.name} · {scan.eventTicket.ticketCode}
                        </p>
                      </div>
                    </div>
                    <span className="shrink-0 text-xs text-muted-foreground">{new Date(scan.scannedAt).toLocaleTimeString("en-IN")}</span>
                  </div>
                ))
              ) : (
                <p className="p-6 text-center text-sm text-muted-foreground">No scans yet.</p>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Setup, not door work: which areas each ticket type opens. Below the scanner so staff at the door see the scanner first.
          Event ticket types (and their areas) exist only for events that are not an exhibition's own event. */}
      {selectedEventId && <BadgePrintCard eventId={selectedEventId} autoPrint={autoBadge} onAutoPrintChange={changeAutoBadge} />}
      {selectedEventId && <BadgeDeskCard eventId={selectedEventId} canEdit={hasOrganizerPermission(user?.roles, "event:update")} />}

      {selectedEventId && !linkedExhibitionId && hasOrganizerPermission(user?.roles, "ticketType:manage") && <TicketZonesCard eventId={selectedEventId} />}

      <div className="rounded-lg border border-warning/40 bg-warning/10 p-4 text-sm text-muted-foreground">
        <strong className="text-foreground">Stay online:</strong> Tickets are checked in online only, so two scanners never both let the same
        ticket in. If this device goes offline, keep people waiting until it reconnects.
      </div>
    </div>
  );
}
