import { sortByStallCode } from "@/lib/stallCodes";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { PageHeader } from "@/components/ui/page-header";
import { QrCode, Keyboard, CheckCircle2, AlertCircle, Users, MapPin } from "lucide-react";
import { QRCodeScanner } from "@/components/exhibitor/scanner/QRCodeScanner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { toast } from "sonner";
import { ApiError } from "@/lib/apiClient";
import { useLeadCaptureContexts, useResolveLeadTicketQr, useCaptureLeadFromTicket } from "@/hooks/exhibitor/useEventLeadCapture";
import { VisitorPassPanel } from "@/components/exhibitor/VisitorPassPanel";
import type { VisitorAtStall } from "@/hooks/exhibitor/useExhibitorExpoPass";
import { normalizeLeadCaptureStallId } from "@/lib/exhibitorProfile";

export default function UniversalLeadCapture() {
  const { data: contexts = [], isLoading, isError, refetch } = useLeadCaptureContexts();
  const resolveTicket = useResolveLeadTicketQr();
  const captureLead = useCaptureLeadFromTicket();

  const [contextId, setContextId] = useState("");
  const [stallId, setStallId] = useState("");
  const [priority, setPriority] = useState<"LOW" | "MEDIUM" | "HIGH">("MEDIUM");
  const [notes, setNotes] = useState("");
  const [manualCode, setManualCode] = useState("");
  const [result, setResult] = useState<{
    status: "success" | "duplicate" | "error";
    name?: string | null;
    email?: string | null;
    phone?: string | null;
    ticketCode?: string;
    /** Why nothing was captured, kept on screen after the toast has gone. */
    reason?: string;
  } | null>(null);

  // The scanned visitor's Expo Pass, when the event has one.
  const [pass, setPass] = useState<{ view: VisitorAtStall; ticketId: string; eventId: string; exhibitorBusinessId: string } | null>(null);

  const context = contexts.find((item) => item.contextId === contextId);
  const availableStalls = sortByStallCode(context?.stalls ?? []);

  // Exhibiting at one event with one stall is the usual case: nothing to pick, straight to the camera.
  const onlyContext = contexts.length === 1 ? contexts[0] : undefined;
  const onlyContextId = onlyContext?.contextId;
  const onlyStallId = onlyContext?.stalls.length === 1 ? onlyContext.stalls[0].id : undefined;
  useEffect(() => {
    if (!onlyContextId) return;
    setContextId(onlyContextId);
    if (onlyStallId) setStallId(onlyStallId);
  }, [onlyContextId, onlyStallId]);

  const capture = async (qrPayload: string) => {
    if (!context) {
      toast.error("Pick where you're exhibiting before scanning");
      return;
    }
    if (!qrPayload.trim()) return;

    setResult(null);
    setPass(null);
    try {
      const resolved = await resolveTicket.mutateAsync({
        eventId: context.eventId,
        exhibitorBusinessId: context.exhibitorBusinessId,
        exhibitionExhibitorId: context.exhibitionExhibitorId ?? undefined,
        eventExhibitorParticipationId: context.eventExhibitorParticipationId ?? undefined,
        qrPayload: qrPayload.trim(),
      });
      const captured = await captureLead.mutateAsync({
        eventId: context.eventId,
        ticketId: resolved.ticket.id,
        exhibitorBusinessId: resolved.exhibitorBusinessId,
        exhibitionExhibitorId: resolved.exhibitionExhibitorId ?? undefined,
        eventExhibitorParticipationId: resolved.eventExhibitorParticipationId ?? context.eventExhibitorParticipationId ?? undefined,
        stallId: context.exhibitionId ? normalizeLeadCaptureStallId(stallId) : undefined,
        priority,
        notes: notes.trim() || undefined,
      });

      if (captured.expoPass) setPass({ view: captured.expoPass, ticketId: resolved.ticket.id, eventId: context.eventId, exhibitorBusinessId: resolved.exhibitorBusinessId });

      if (captured.duplicate) {
        setResult({
          status: "duplicate",
          name: resolved.ticket.attendeeName,
          email: resolved.ticket.attendeeEmail,
          phone: resolved.ticket.attendeePhone,
          ticketCode: resolved.ticket.ticketCode,
        });
      } else {
        setResult({
          status: "success",
          name: resolved.ticket.attendeeName,
          email: resolved.ticket.attendeeEmail,
          phone: resolved.ticket.attendeePhone,
          ticketCode: resolved.ticket.ticketCode,
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Couldn't add this visitor";
      const reason = error instanceof ApiError ? message : "Check that this is the visitor's ticket for this event and that they have entered the event.";
      setResult({ status: "error", reason });
    }
  };

  const handleManual = () => {
    if (!manualCode.trim()) return;
    void capture(manualCode);
    setManualCode("");
  };

  if (isLoading) return <LoadingState label="Loading your events..." />;
  if (isError) return <ErrorState description="Couldn't load the events you're exhibiting at." onRetry={() => refetch()} />;

  if (contexts.length === 0) {
    return (
      <div className="space-y-6">
        <PageHeader title="Scan visitors" />
        <EmptyState
          icon={Users}
          title="Nowhere to scan visitors yet"
          description="You can scan visitors at events where your booking is confirmed. Finish a pending booking to start."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button asChild><Link to="/exhibitor-dashboard/participations">View my bookings</Link></Button>
              <Button asChild variant="outline"><Link to="/exhibitor-dashboard/leads">Back to leads</Link></Button>
            </div>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Scan visitors" description="Scan a visitor's ticket to add them to your leads." />

      <div className="grid grid-cols-1 lg:grid-cols-[1.1fr_.9fr] gap-6">
        {/* On a phone the answer to a scan comes above the camera, not below the fold. */}
        <div className="contents lg:block lg:min-w-0 lg:space-y-6">
          <div className="min-w-0 bg-card border border-border rounded-xl p-6 space-y-4 max-lg:order-1">
            <div className="space-y-2">
              <Label htmlFor="lead-capture-event">Where you're exhibiting</Label>
              <Select value={contextId} onValueChange={(value) => { setContextId(value); setStallId(""); setResult(null); setPass(null); }}>
                <SelectTrigger id="lead-capture-event">
                  <SelectValue placeholder="Pick an event" />
                </SelectTrigger>
                <SelectContent>
                  {contexts.map((item) => (
                    <SelectItem key={item.contextId} value={item.contextId}>
                      {item.eventTitle} — {item.business.companyName ?? `Business ${item.exhibitorBusinessId.slice(0, 8)}`}{item.exhibitionName && item.exhibitionName !== item.eventTitle ? ` — ${item.exhibitionName}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {context && (
              <>
                <div className="rounded-lg bg-secondary/50 p-4 flex items-start gap-3">
                  <MapPin className="w-5 h-5 mt-0.5 text-primary" />
                  <div>
                    <p className="font-medium">{context.business.companyName ?? "Your business"}</p>
                    <p className="text-sm text-muted-foreground">{context.exhibitionName && context.exhibitionName !== context.eventTitle ? `${context.exhibitionName} · ` : ""}{context.eventTitle}</p>
                    <p className="text-xs text-muted-foreground mt-1">Visitors need to have entered the event before you can scan them.</p>
                  </div>
                </div>

                {context.exhibitionId && (
                  <div className="space-y-2">
                    <Label htmlFor="lead-capture-stall">Stall / Booth</Label>
                    <Select value={stallId} onValueChange={setStallId}>
                      <SelectTrigger id="lead-capture-stall">
                        <SelectValue placeholder="Select your stall (optional)" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">No specific stall</SelectItem>
                        {availableStalls.map((stall) => (
                          <SelectItem key={stall.id} value={stall.id}>{stall.code}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Priority</Label>
                    <Select value={priority} onValueChange={(value) => setPriority(value as typeof priority)}>
                      <SelectTrigger aria-label="Priority"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="LOW">Low</SelectItem>
                        <SelectItem value="MEDIUM">Medium</SelectItem>
                        <SelectItem value="HIGH">High</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Notes</Label>
                    <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What were they interested in? (optional)" rows={3} />
                  </div>
                </div>
              </>
            )}
          </div>

          <div className="min-w-0 bg-card border border-border rounded-xl p-6 max-lg:order-3">
            <Tabs defaultValue="camera" className="space-y-4">
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="camera"><QrCode className="w-4 h-4 mr-2 inline" />Camera</TabsTrigger>
                <TabsTrigger value="manual"><Keyboard className="w-4 h-4 mr-2 inline" />Paste code</TabsTrigger>
              </TabsList>

              <TabsContent value="camera">
                <QRCodeScanner
                  onScan={(code) => void capture(code)}
                  isActive={Boolean(context)}
                  busy={resolveTicket.isPending || captureLead.isPending}
                />
              </TabsContent>

              <TabsContent value="manual" className="space-y-3">
                <Input
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleManual()}
                  placeholder="Paste the text from the ticket's QR code"
                  disabled={!context || resolveTicket.isPending || captureLead.isPending}
                />
                <Button className="w-full" onClick={handleManual} disabled={!context || !manualCode.trim() || resolveTicket.isPending || captureLead.isPending}>
                  {resolveTicket.isPending || captureLead.isPending ? "Adding..." : "Add visitor"}
                </Button>
                <p className="text-xs text-muted-foreground">Use this when the camera can't read a ticket.</p>
              </TabsContent>
            </Tabs>
          </div>
        </div>

        <div className="contents lg:block lg:min-w-0 lg:space-y-6">
          {result ? (
            <div role="status" className={`min-w-0 rounded-xl border-2 p-4 max-lg:order-2 sm:p-6 ${result.status === "success" ? "border-success/30 bg-success/10" : result.status === "duplicate" ? "border-warning/30 bg-warning/10" : "border-destructive/30 bg-destructive/10"}`}>
              <div className="flex items-center gap-3">
                {result.status === "success" ? <CheckCircle2 className="w-10 h-10 shrink-0 text-success-ink" /> : <AlertCircle className="w-10 h-10 shrink-0 text-warning-ink" />}
                <div>
                  <p className="font-semibold text-lg">
                    {result.status === "success" ? "Visitor added" : result.status === "duplicate" ? "Already in your leads" : "Couldn't add this visitor"}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {result.status === "error" ? `Nothing was added.${result.reason ? ` ${result.reason}` : ""}` : result.name || "Visitor"}
                  </p>
                </div>
              </div>
              {result.status !== "error" && (
                <div className="mt-5 space-y-2 text-sm">
                  {result.email && <p><span className="text-muted-foreground">Email:</span> {result.email}</p>}
                  {result.phone && <p><span className="text-muted-foreground">Phone:</span> {result.phone}</p>}
                  {result.ticketCode && <p><span className="text-muted-foreground">Ticket:</span> {result.ticketCode}</p>}
                </div>
              )}
            </div>
          ) : (
            <div className="bg-card border border-border rounded-xl p-8 text-center max-lg:hidden">
              <QrCode className="w-14 h-14 mx-auto mb-4 text-muted-foreground/40" />
              <p className="font-medium">Ready to scan</p>
              <p className="text-sm text-muted-foreground mt-1">Point the camera at a visitor's ticket.</p>
            </div>
          )}

          {pass && <div className="min-w-0 max-lg:order-2"><VisitorPassPanel key={pass.ticketId} pass={pass.view} ticketId={pass.ticketId} eventId={pass.eventId} exhibitorBusinessId={pass.exhibitorBusinessId} onChange={(view) => setPass({ ...pass, view })} /></div>}

          <div className="bg-card border border-border rounded-xl p-5 max-lg:order-4">
            <p className="font-medium">Good to know</p>
            <ul className="mt-3 space-y-2 text-sm text-muted-foreground list-disc pl-5">
              <li>Scanning here doesn't check visitors into the event.</li>
              <li>Visitors need to have entered the event first.</li>
              <li>Scanning the same visitor twice won't add them twice.</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
