import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AlertCircle, BarChart3, CheckCircle2, Clock3, QrCode, Search, ShieldAlert, UserRound, XCircle } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { ApiError } from "@/lib/apiClient";
import { QRCodeScanner } from "@/components/exhibitor/scanner/QRCodeScanner";
import { OfflineIndicator } from "@/components/exhibitor/scanner/OfflineIndicator";
import { useAllEvents } from "@/hooks/useEvents";
import {
  useEventCheckInZones,
  useEventTicketCheckInLookup,
  useUniversalEventTicketCheckIn,
  useUniversalEventTicketCheckInSummary,
  type UniversalCheckInInput,
} from "@/hooks/organizer/useUniversalCheckIn";
import { CHECK_IN_EVENT_KEY, defaultCheckInEventId, scanResultTone, type CheckInScanState } from "@/lib/checkInEvent";
import { StatusBadge } from "@/components/ui/status-badge";
import { cn } from "@/lib/utils";
import { useLegacyTicketScan, type CheckInResult } from "@/hooks/useLegacyTicketScan";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import TicketZonesCard from "@/components/organizer/TicketZonesCard";
import { scanResultTitle } from "@/lib/scanResult";
import type { ScannerTicketBooking } from "@/types/exhibitor";

/**
 * One check-in scanner for every ticket an organizer issues. The scanned code
 * decides the pipeline, the person at the gate never has to:
 *  - "ETX1.…" signed payloads are event tickets -> /api/event-ticket-check-ins
 *  - a bare UUID is an older exhibition ticket. Converted ones (see
 *    server/src/lib/legacyTicketConversion.ts) are event tickets too, so the
 *    code goes to /api/event-ticket-check-ins first; only a booking that has
 *    not been converted yet falls back to /api/bookings/tickets.
 * Both pipelines are server-validated: duplicate scans are rejected and every
 * check-in/override is audited on the server.
 */
type ScanState = CheckInScanState;

interface ScanResult {
  state: ScanState;
  title: string;
  message: string;
  attendeeName?: string | null;
  attendeeEmail?: string | null;
  ticketCode?: string;
  ticketTypeName?: string | null;
  seatLabel?: string | null;
  timestamp: Date;
  /** Exhibition ticket that may be let back in with an audited override. */
  overrideBooking?: ScannerTicketBooking;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isExhibitionTicketCode = (code: string) => UUID.test(code);
/** A whole scanned code pasted or typed in, rather than a search for a name or ticket code. */
const isScannableCode = (value: string) => value.startsWith("ETX1.") || UUID.test(value);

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

function fromLegacy(result: CheckInResult): ScanResult {
  const known = result.booking.id !== "unknown";
  const state: ScanState =
    result.status === "success" ? "success" : result.status === "duplicate" ? "duplicate" : result.status === "offline-queued" ? "queued" : "rejected";
  const message =
    result.reason ??
    (state === "success"
      ? "Ticket checked in successfully."
      : state === "duplicate"
        ? "This ticket has already been checked in"
        : state === "queued"
          ? "Saved on this device. Not checked in until the server confirms it after reconnecting."
          : "This code didn't match a ticket for your events.");
  return {
    state,
    title: state === "rejected" ? (known ? "Check-in Rejected" : "Ticket Not Found") : scanResultTitle(result.status, result.booking.id),
    message,
    attendeeName: known ? result.booking.attendeeName : null,
    attendeeEmail: known ? result.booking.attendeeEmail : null,
    ticketTypeName: result.booking.ticketType?.name ?? null,
    timestamp: result.timestamp,
    overrideBooking: state === "duplicate" && known ? result.booking : undefined,
  };
}

export default function OrganizerScanner() {
  const { user } = useAuth();
  const canOverride = hasOrganizerPermission(user?.roles, "checkin:override");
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
  const [universalProcessing, setUniversalProcessing] = useState(false);
  const checkIn = useUniversalEventTicketCheckIn();
  const { data: summary } = useUniversalEventTicketCheckInSummary(selectedEventId);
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
  const recordLegacy = useCallback((result: CheckInResult) => record(fromLegacy(result)), [record]);
  const legacy = useLegacyTicketScan("organizer", recordLegacy);
  const processing = universalProcessing || legacy.isProcessing;

  const processUniversal = useCallback(
    async (input: UniversalCheckInInput, onNotFound?: () => Promise<void>) => {
      setUniversalProcessing(true);
      try {
        const response = await checkIn.mutateAsync(input);
        record({
          state: "success",
          title: "Check-in Successful",
          attendeeName: response.ticket.attendeeName,
          attendeeEmail: response.ticket.attendeeEmail,
          ticketCode: response.ticket.ticketCode,
          seatLabel: response.ticket.seatLabel,
          message: "Ticket checked in successfully.",
          timestamp: new Date(),
        });
        toast.success("Check-in successful", { description: response.ticket.attendeeName });
      } catch (error) {
        const apiError = error instanceof ApiError ? error : null;
        if (apiError?.status === 404 && onNotFound) {
          setUniversalProcessing(false);
          await onNotFound();
          return;
        }
        const duplicate = apiError?.status === 409 && apiError.message.toLowerCase().includes("already");
        const state: ScanState = duplicate ? "duplicate" : apiError ? "rejected" : "error";
        const firstScan = (apiError?.body?.lastCheckIn as { scannedAt?: string } | null | undefined)?.scannedAt;
        const message = duplicate && firstScan
          ? `This ticket was already checked in at ${new Date(firstScan).toLocaleTimeString()}${new Date(firstScan).toDateString() === new Date().toDateString() ? "" : ` on ${new Date(firstScan).toLocaleDateString()}`}.`
          : apiError?.message ?? "The check-in request failed. Please try again.";
        record({ state, title: duplicate ? "Already Checked In" : "Check-in Rejected", message, timestamp: new Date() });
        toast.error(duplicate ? "Already checked in" : "Check-in rejected", { description: message });
      } finally {
        setUniversalProcessing(false);
      }
    },
    [checkIn, record],
  );

  const processScan = useCallback(
    async (raw: string) => {
      const code = raw.trim();
      if (processing || !code || !selectedEventId) return;
      const input = { qrPayload: code, eventId: selectedEventId, ...(activeZone ? { zone: activeZone } : {}) };
      if (!isExhibitionTicketCode(code)) {
        await processUniversal(input);
        return;
      }
      await processUniversal(input, async () => {
        if (!linkedExhibitionId) {
          const message = `This code didn't match a ticket for ${selectedEvent?.title ?? "the selected event"}.`;
          record({ state: "rejected", title: "Ticket Not Found", message, timestamp: new Date() });
          toast.error("Ticket not found", { description: message });
          return;
        }
        await legacy.processCheckIn(code, linkedExhibitionId);
      });
    },
    [activeZone, legacy, linkedExhibitionId, processUniversal, processing, record, selectedEvent?.title, selectedEventId],
  );

  const manualSubmit = () => {
    const value = lookupInput.trim();
    if (!value || !isScannableCode(value)) return;
    setLookupInput("");
    setLookupQuery("");
    void processScan(value);
  };

  const checkInFound = async (ticket: { id: string; source: "ticket" | "booking"; qrCode: string | null }) => {
    if (processing || !selectedEventId) return;
    // An exhibition's older booking is checked in by its QR code, exactly as if it had been scanned.
    if (ticket.source === "booking" && ticket.qrCode) await processScan(ticket.qrCode);
    else await processUniversal({ ticketId: ticket.id, eventId: selectedEventId, ...(activeZone ? { zone: activeZone } : {}) });
    void lookup.refetch();
  };

  const sessionSuccess = recent.filter((r) => r.state === "success").length;
  const sessionDuplicates = recent.filter((r) => r.state === "duplicate").length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Check-in"
        description="Scan any ticket for your event at the entrance: event tickets and exhibition tickets work in the same scanner."
        actions={
<OfflineIndicator />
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
              : "None of your published events has Check-in turned on. Turn on the Check-in module in an event's settings to scan tickets for it."}
          </p>
        )}
      </div>

      {/* Event ticket types (and their areas) exist only for events that are not an exhibition's own event. */}
      {selectedEventId && !linkedExhibitionId && hasOrganizerPermission(user?.roles, "ticketType:manage") && <TicketZonesCard eventId={selectedEventId} />}

      {selectedEventId && summary && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Check-in summary">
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
            <p className="mt-1 text-2xl font-semibold">{summary.counts.checkInRate}%</p>
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-border bg-card p-5">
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
                <QRCodeScanner onScan={(code) => void processScan(code)} isActive={!processing} />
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
                      <li key={`${ticket.source}-${ticket.id}`} className="flex flex-wrap items-center justify-between gap-3 p-3">
                        <div className="min-w-0">
                          <p className="truncate font-medium">{ticket.attendeeName}</p>
                          <p className="truncate text-xs text-muted-foreground">{ticket.attendeeEmail}</p>
                          <p className="text-xs text-muted-foreground"><span className="font-mono">{ticket.ticketCode}</span> · {ticket.ticketTypeName}{ticket.seatLabel ? ` · ${ticket.seatLabel}` : ""}</p>
                        </div>
                        {ticket.status === "ACTIVE" ? (
                          <Button size="sm" disabled={processing} onClick={() => void checkInFound(ticket)} aria-label={`Check in ${ticket.attendeeName}`}>
                            <CheckCircle2 className="mr-1.5 h-4 w-4" />Check in
                          </Button>
                        ) : (
                          <div className="text-right">
                            <StatusBadge status={status.badge} label={status.label} />
                            {ticket.checkedInAt && <p className="mt-1 text-xs text-muted-foreground">{new Date(ticket.checkedInAt).toLocaleTimeString()}</p>}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </TabsContent>
          </Tabs>
        </div>

        <div className="space-y-6">
          {lastResult ? (
            <div className={cn("rounded-xl border-2 p-6", scanResultTone(lastResult.state))} role="status" aria-live="polite">
              <div className="flex items-center gap-4">
                {resultIcon(lastResult.state)}
                <div>
                  <h2 className="font-semibold">{lastResult.title}</h2>
                  <p className="text-sm text-muted-foreground">{lastResult.message}</p>
                </div>
              </div>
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
              {lastResult.overrideBooking && canOverride && (
                <div className="mt-4 border-t border-border pt-4">
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full gap-2"
                    disabled={legacy.overridingId === lastResult.overrideBooking.id}
                    onClick={() => void legacy.handleForceReentry(lastResult.overrideBooking!)}
                  >
                    <ShieldAlert className="h-4 w-4" />
                    {legacy.overridingId === lastResult.overrideBooking.id ? "Authorizing..." : "Authorize re-entry"}
                  </Button>
                  <p className="mt-2 text-center text-xs text-muted-foreground">Owner/admin only. Recorded as an explicit override, not a normal check-in.</p>
                </div>
              )}
              <p className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
                <Clock3 className="h-3.5 w-3.5" />
                {lastResult.timestamp.toLocaleTimeString()}
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-border p-10 text-center text-muted-foreground">
              <QrCode className="mx-auto mb-3 h-10 w-10 opacity-40" />
              <p>No scan yet</p>
              <p className="text-sm">Scan a ticket to see the result.</p>
            </div>
          )}

          <div className="rounded-xl border border-border bg-card">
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
                        <p className="truncate text-sm font-medium">{scan.attendeeName || scan.title}</p>
                        <p className="truncate text-xs text-muted-foreground">{scan.ticketCode || scan.ticketTypeName || scan.message}</p>
                      </div>
                    </div>
                    <span className="shrink-0 text-xs text-muted-foreground">{scan.timestamp.toLocaleTimeString()}</span>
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
                    <span className="shrink-0 text-xs text-muted-foreground">{new Date(scan.scannedAt).toLocaleTimeString()}</span>
                  </div>
                ))
              ) : (
                <p className="p-6 text-center text-sm text-muted-foreground">No scans yet.</p>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="rounded-lg border border-warning/40 bg-warning/10 p-4 text-sm text-muted-foreground">
        <strong className="text-foreground">Operational note:</strong> Event tickets can only be checked in online. Exhibition tickets scanned offline are
        saved on this device and count only once the server confirms them, so two scanners never both grant entry.
      </div>
    </div>
  );
}
