import { lazy, Suspense, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, CalendarDays, MapPin, Building2, Store, Globe, Mail, Phone, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { ApiError, getActiveExhibitorBusinessId } from "@/lib/apiClient";
import { useAuth } from "@/hooks/useAuth";
import { usePublicEvent, usePublicEventStalls } from "@/hooks/usePublicEvents";
import { formatExhibitorCurrency } from "@/lib/exhibitorProfile";
import { useApplyToExhibition, useParticipations } from "@/hooks/exhibitor/useParticipations";
import { hasExhibitorPermission, hasExhibitorPermissionForBusiness } from "@/lib/permissions";
import { useApplyToEvent, useMyEventParticipations } from "@/hooks/exhibitor/useEventExhibitorParticipations";
import { parseTerms } from "@/lib/eventTerms";
import { formatDateRange } from "@/lib/dateRange";
import { formatPlace } from "@/lib/place";
import { useBusiness, useUpdateBusiness } from "@/hooks/exhibitor/useBusiness";
import { businessNameError, isBusinessNameRequiredError, needsBusinessName } from "@/lib/exhibitorBusinessName";
import { BusinessNameField } from "@/components/exhibitor/BusinessNameField";

const ExhibitorStallMap = lazy(() => import("@/components/exhibitor/ExhibitorStallMap"));

const participationLabels: Record<string, string> = {
  applied: "Application submitted", approved: "Approved — stall selection available", rejected: "Application not accepted",
  stall_pending: "Stall selection pending", stall_reserved: "Stall reserved", payment_pending: "Payment pending",
  confirmed: "Booking confirmed", cancelled: "Booking cancelled",
};

export default function ExhibitorExhibitionDetail() {
  const { eventId } = useParams<{ eventId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const eventQuery = usePublicEvent(eventId);
  const stallsQuery = usePublicEventStalls(eventId);
  const canViewLegacy = hasExhibitorPermission(user?.roles, "exhibitionExhibitor:view");
  const hasMembership = (user?.roles?.exhibitor?.length ?? 0) > 0;
  const businessId = getActiveExhibitorBusinessId() ?? undefined;
  const canManageLegacy = businessId
    ? hasExhibitorPermissionForBusiness(user?.roles, businessId, "exhibitionExhibitor:manage")
    : user?.userType === "exhibitor" && !hasMembership;
  const canManageEvent = businessId
    ? hasExhibitorPermissionForBusiness(user?.roles, businessId, "eventExhibitor:manage")
    : user?.userType === "exhibitor" && !hasMembership;
  const legacyQuery = useParticipations({ enabled: canViewLegacy });
  const eventApplications = useMyEventParticipations();
  const applyLegacy = useApplyToExhibition();
  const applyEvent = useApplyToEvent();
  // A business applies under its name: one still without a name is asked for it here, before the application goes in.
  const businessQuery = useBusiness();
  const updateBusiness = useUpdateBusiness();
  const [businessName, setBusinessName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [serverAskedForName, setServerAskedForName] = useState(false);

  if (eventQuery.isLoading) return <div className="w-full space-y-4"><Skeleton className="h-48 w-full rounded-2xl" /><Skeleton className="h-8 w-2/3" /><Skeleton className="h-24 w-full" /></div>;
  if (eventQuery.isError || !eventQuery.data) return <ErrorState title="Event unavailable" description="This event could not be loaded. It may have been unpublished or removed." onRetry={() => void eventQuery.refetch()} />;

  const { event, linkedExhibitionId } = eventQuery.data;
  const data = eventQuery.data;
  const standalone = event.eventType !== "EXHIBITION" && !linkedExhibitionId;
  const supported = standalone || (event.eventType === "EXHIBITION" && Boolean(linkedExhibitionId));
  if (!supported) return <EmptyState icon={Store} title="Applications unavailable" description="This event is not currently accepting exhibitor applications." action={<Button asChild variant="outline"><Link to="/exhibitor-dashboard/discover">Back to discover</Link></Button>} />;

  // The selected business's own application: another business the person belongs to may have applied separately.
  const existingLegacy = linkedExhibitionId
    ? (legacyQuery.data ?? []).find((item) => item.exhibitionId === linkedExhibitionId && (!businessId || item.exhibitorBusinessId === businessId))
    : undefined;
  const existingEvent = standalone && businessId
    ? (eventApplications.data ?? []).find((item) => item.eventId === event.id && item.exhibitorBusinessId === businessId)
    : undefined;
  // A booking they cancelled is over: they can apply again.
  const cancelledBefore = existingLegacy?.status === "cancelled";
  const existing = (cancelledBefore ? undefined : existingLegacy) ?? existingEvent;
  const canApply = standalone ? canManageEvent : canManageLegacy;
  const busy = applyLegacy.isPending || applyEvent.isPending || updateBusiness.isPending;
  const businessKnown = businessQuery.isSuccess && !businessQuery.isSelectionRequired;
  const askForName = canApply && !existing && (serverAskedForName || (businessKnown && needsBusinessName(businessQuery.data?.companyName)));
  const statusPath = standalone ? "/exhibitor-dashboard/event-applications" : "/exhibitor-dashboard/participations";
  const status = existingEvent?.status ?? existingLegacy?.status;
  const readyForStall = status === "approved" || status === "stall_pending";
  // Once a stall is chosen it is shown right here, so the exhibitor need not open My bookings to see which one.
  const myStalls = existingLegacy && existingLegacy.status !== "cancelled" ? (existingLegacy.stalls ?? []) : [];
  const terms = parseTerms(event.terms);
  const organizer = event.organizer;
  const organizerPlace = [organizer.city, organizer.state].filter(Boolean).join(", ");
  const organizerContact = organizer as typeof organizer & { publicEmail?: string | null; publicPhone?: string | null };
  const hasContact = Boolean(organizerContact.publicEmail || organizerContact.publicPhone || organizer.website);
  const stallSummary = stallsQuery.data?.summary;
  const stallTypes = stallsQuery.data?.types ?? [];
  const sellsStalls = (stallSummary?.total ?? 0) > 0;
  const priceLabel = (from: number, to: number) => (from === to ? formatExhibitorCurrency(from) : `${formatExhibitorCurrency(from)} – ${formatExhibitorCurrency(to)}`);

  const onNameRequired = (error: unknown) => {
    if (!isBusinessNameRequiredError(error)) return false;
    setServerAskedForName(true);
    toast.error("Add your business name, then apply again.");
    return true;
  };

  const handleApply = async () => {
    if (!canApply) { toast.error("Your business role does not allow submitting exhibitor applications. Ask a business owner or administrator."); return; }
    if (askForName) {
      const problem = businessNameError(businessName);
      setNameError(problem);
      if (problem) return;
      try {
        await updateBusiness.mutateAsync({ companyName: businessName.trim() });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not save your business name.");
        return;
      }
      setServerAskedForName(false);
    }
    if (standalone) {
      applyEvent.mutate({ eventId: event.id }, {
        onSuccess: () => { toast.success("Event application submitted."); navigate("/exhibitor-dashboard/event-applications"); },
        onError: (error) => {
          if (onNameRequired(error)) return;
          if (error instanceof ApiError && error.status === 409) { toast.info("An application already exists. Check Event Applications for its status."); navigate("/exhibitor-dashboard/event-applications"); return; }
          toast.error(error instanceof Error ? error.message : "Could not submit the event application.");
        },
      });
      return;
    }
    if (!linkedExhibitionId) return;
    applyLegacy.mutate(linkedExhibitionId, {
      onSuccess: (participation) => { toast.success(participation.status === "approved" ? "You are approved. Pick your stall now." : "Application submitted successfully."); navigate("/exhibitor-dashboard/participations"); },
      onError: (error) => {
        if (onNameRequired(error)) return;
        if (error instanceof ApiError && error.status === 409) { toast.info("Your business has already applied. Check My bookings for its status."); navigate("/exhibitor-dashboard/participations"); return; }
        toast.error(error instanceof Error ? error.message : "Could not submit the application.");
      },
    });
  };

  // One primary action for the sticky bar and the header, chosen from the application state.
  // One sentence that says whether this business can apply, and if not, why.
  const applyNote = existing ? null
    : data.ended ? "This event has ended. Applications are closed."
    : !canApply ? null
    : sellsStalls && (stallSummary?.available ?? 0) === 0 ? "All stalls are taken. You can still apply; the organizer may release more."
    : "Applications are open. The organizer reviews each one, then you pick a stall and pay.";
  // The map offers "Apply" only when this business can apply right now (a missing business name is asked for above).
  const canApplyFromMap = canApply && !existing && !data.ended && !askForName && !standalone;
  const primaryAction = data.ended && !existing ? null : existing
    ? <Button asChild className="h-12 flex-1"><Link to={statusPath}>{readyForStall && !standalone ? "Select stall" : status === "confirmed" ? "View my booking" : "View my application"}</Link></Button>
    : <Button className="h-12 flex-1" onClick={() => void handleApply()} disabled={busy || !canApply || (standalone && eventApplications.isLoading)}>{busy ? "Submitting..." : cancelledBefore ? "Apply again" : "Apply to exhibit"}</Button>;

  return (
    <div className="w-full space-y-5 pb-24 lg:pb-0">
      <Link to="/exhibitor-dashboard/discover" className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground md:min-h-0"><ArrowLeft className="h-4 w-4" />Back to discover</Link>

      <header className="overflow-hidden rounded-2xl border bg-card">
        <div className="aspect-[16/7] max-h-72 w-full bg-muted">
          {event.coverImageUrl ? <img src={event.coverImageUrl} alt="" className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center text-muted-foreground"><Store className="h-12 w-12 opacity-40" /></div>}
        </div>
        <div className="space-y-3 p-4 sm:p-6">
          {event.category && <Badge variant="secondary" className="font-normal">{event.category.name}</Badge>}
          <h1 className="font-display text-page-title">{event.title}</h1>
          <div className="grid gap-2 text-sm text-muted-foreground sm:grid-cols-2">
            <p className="flex items-center gap-2"><CalendarDays className="h-4 w-4 shrink-0" aria-hidden="true" />{formatDateRange(event.startDate, event.endDate)}</p>
            {(event.venue || event.city) && <p className="flex items-center gap-2"><MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />{formatPlace(event.venue, event.city)}</p>}
            <p className="flex items-center gap-2"><Building2 className="h-4 w-4 shrink-0" aria-hidden="true" />Organized by {organizer.name}</p>
          </div>
          {askForName && (
            <div className="lg:max-w-md">
              <BusinessNameField id="apply-business-name" value={businessName} onChange={(value) => { setBusinessName(value); if (nameError) setNameError(null); }} error={nameError} />
            </div>
          )}
          <div className="hidden lg:flex lg:max-w-md">{primaryAction}</div>
          {applyNote && <p className="text-sm text-muted-foreground">{applyNote}</p>}
          {!canApply && !existing && <p className="text-xs text-muted-foreground">Your current business membership does not have permission to submit applications. Ask a business owner or administrator to apply.</p>}
        </div>
      </header>

      {sellsStalls && stallSummary && !data.ended && (
        <section aria-label="Stall availability" className="grid grid-cols-4 divide-x divide-border rounded-2xl border bg-card py-4 text-center">
          <div><p className="text-xl font-semibold text-success-ink">{stallSummary.available}</p><p className="text-xs text-muted-foreground">Free</p></div>
          <div><p className="text-xl font-semibold">{stallSummary.total - stallSummary.available}</p><p className="text-xs text-muted-foreground">Taken</p></div>
          <div><p className="text-xl font-semibold">{stallSummary.total}</p><p className="text-xs text-muted-foreground">Total</p></div>
          <div><p className="text-xl font-semibold text-primary">{stallSummary.startingPrice === null ? "—" : formatExhibitorCurrency(stallSummary.startingPrice)}</p><p className="text-xs text-muted-foreground">From</p></div>
        </section>
      )}

      <Tabs defaultValue="overview" className="w-full">
        <TabsList className={`grid h-auto w-full ${sellsStalls && !data.ended ? "grid-cols-4 sm:max-w-lg" : "grid-cols-3 sm:max-w-md"}`}>
          <TabsTrigger value="overview" className="min-h-11 md:min-h-9">Overview</TabsTrigger>
          {sellsStalls && !data.ended && <TabsTrigger value="stalls" className="min-h-11 md:min-h-9">Stalls</TabsTrigger>}
          <TabsTrigger value="terms" className="min-h-11 md:min-h-9">Terms</TabsTrigger>
          <TabsTrigger value="contact" className="min-h-11 md:min-h-9">Contact</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-4 grid gap-4 md:grid-cols-[minmax(0,1fr)_320px]">
          <Card>
            <CardHeader><CardTitle as="h2">About this event</CardTitle></CardHeader>
            <CardContent><p className="whitespace-pre-line text-sm leading-6 text-muted-foreground">{event.description || "The organizer has not added a description yet."}</p></CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle as="h2">Application status</CardTitle></CardHeader>
            <CardContent>
              {existing ? (
                <div className="space-y-2">
                  <p className="text-sm font-medium">{participationLabels[status ?? ""] ?? status}</p>
                  {myStalls.length > 0 && <p className="text-sm">Your stall{myStalls.length > 1 ? "s" : ""}: <span className="font-medium">{myStalls.map((stall) => stall.code ?? "Stall").join(", ")}</span></p>}
                  <p className="text-xs text-muted-foreground">Your business already has an application for this event.</p>
                  {(existingEvent?.reviewNote ?? existingLegacy?.reviewNote) && <p className="text-sm text-muted-foreground">Organizer response: {existingEvent?.reviewNote ?? existingLegacy?.reviewNote}</p>}
                </div>
              ) : <p className="text-sm text-muted-foreground">{cancelledBefore ? "Your business cancelled its booking for this event. You can apply again." : "No application has been submitted by your business yet."}</p>}
            </CardContent>
          </Card>
        </TabsContent>

        {sellsStalls && !data.ended && (
          <TabsContent value="stalls" className="mt-4 space-y-3">
            {linkedExhibitionId && (
              <Suspense fallback={<Skeleton className="h-72 w-full rounded-2xl" />}>
                <ExhibitorStallMap exhibitionId={linkedExhibitionId} canApply={canApplyFromMap || Boolean(existing)} onApply={canApplyFromMap ? () => void handleApply() : undefined} applyPending={busy} />
              </Suspense>
            )}
            {stallTypes.map((type) => (
              <Card key={`${type.stallType}-${type.size}`}>
                <CardContent className="flex items-start justify-between gap-4 p-4">
                  <div>
                    <p className="font-semibold capitalize">{type.stallType ?? "Standard"} stall</p>
                    {type.size && <p className="text-sm text-muted-foreground">{type.size}</p>}
                  </div>
                  <div className="text-right">
                    <p className="font-semibold">{priceLabel(type.priceFrom, type.priceTo)}</p>
                    <p className={type.available > 0 ? "text-sm text-success-ink" : "text-sm text-muted-foreground"}>
                      {type.available > 0 ? `${type.available} available` : "Sold out"}
                    </p>
                  </div>
                </CardContent>
              </Card>
            ))}
            <p className="text-xs text-muted-foreground">Prices exclude any add-ons and applicable taxes. You can pick an exact stall on the floor plan once your application is approved.</p>
          </TabsContent>
        )}

        <TabsContent value="terms" className="mt-4">
          <Card>
            <CardHeader><CardTitle as="h2">Terms &amp; conditions</CardTitle></CardHeader>
            <CardContent>
              {terms.length === 0 ? (
                <p className="text-sm text-muted-foreground">The organizer has not published participation terms for this event.</p>
              ) : (
                <ol className="space-y-3">
                  {terms.map((term, index) => (
                    <li key={`${index}-${term}`} className="flex gap-3 text-sm">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium text-muted-foreground" aria-hidden="true">{index + 1}</span>
                      <span className="pt-0.5 text-foreground">{term}</span>
                    </li>
                  ))}
                </ol>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="contact" className="mt-4">
          <Card>
            <CardHeader><CardTitle as="h2">Organizer details</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-center gap-3 rounded-xl bg-muted/50 p-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-full bg-background text-muted-foreground"><Users className="h-5 w-5" aria-hidden="true" /></div>
                <div>
                  <p className="font-medium">{organizer.name}</p>
                  <p className="text-xs text-muted-foreground">{organizerPlace || "Event Organizer"}</p>
                </div>
              </div>
              {organizerContact.publicPhone && (
                <a href={`tel:${organizerContact.publicPhone.replace(/[^\d+]/g, "")}`} className="flex min-h-11 items-center gap-3 rounded-xl bg-muted/50 p-3 hover:bg-muted">
                  <Phone className="h-5 w-5 text-success-ink" aria-hidden="true" />
                  <span><span className="block text-xs text-muted-foreground">Phone</span>{organizerContact.publicPhone}</span>
                </a>
              )}
              {organizerContact.publicEmail && (
                <a href={`mailto:${organizerContact.publicEmail}`} className="flex min-h-11 items-center gap-3 rounded-xl bg-muted/50 p-3 hover:bg-muted">
                  <Mail className="h-5 w-5 text-primary" aria-hidden="true" />
                  <span><span className="block text-xs text-muted-foreground">Email</span>{organizerContact.publicEmail}</span>
                </a>
              )}
              {organizer.website && (
                <a href={organizer.website} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center gap-3 rounded-xl bg-muted/50 p-3 hover:bg-muted">
                  <Globe className="h-5 w-5 text-primary" aria-hidden="true" />
                  <span><span className="block text-xs text-muted-foreground">Website</span>{organizer.website}</span>
                </a>
              )}
              {!hasContact && <p className="text-sm text-muted-foreground">This organizer has not published contact details. You can message them after you apply.</p>}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {primaryAction && (
        <div className="fixed inset-x-0 bottom-16 z-30 border-t border-border bg-card/95 p-3 backdrop-blur lg:hidden">
          <div className="mx-auto flex max-w-xl gap-3">{primaryAction}</div>
        </div>
      )}
    </div>
  );
}
