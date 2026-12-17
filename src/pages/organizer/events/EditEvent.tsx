import { useEffect, useState } from "react";
import { eventTypeLabel } from "@/lib/eventLabels";
import { CityPicker } from "@/components/ui/city-picker";
import { useFieldFromHash } from "@/hooks/useFieldFromHash";
import { Check, ExternalLink } from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import { useEvent, useEventModules, useUpdateEvent, type EventStatus, type ProcessingFeePayer } from "@/hooks/useEvents";
import { useUpdateExhibition } from "@/hooks/exhibitor/useExhibitions";
import { VenuePicker } from "@/components/venue/VenuePicker";
import EventCategorySelector from "@/components/events/EventCategorySelector";
import { EventLanguagesField } from "@/components/events/EventLanguagesField";
import { EventAttendanceFields } from "@/components/events/EventAttendanceFields";
import type { AttendanceMode } from "@/lib/attendanceMode";
import { useOrganizerEventGenres } from "@/hooks/platform/usePlatformAdmin";
import { EventImageField } from "@/components/events/EventImageField";
import { EventSeoSection } from "@/components/events/EventSeoSection";
import EventModuleConfiguration from "@/components/events/EventModuleConfiguration";
import UniversalEventWorkspaceNav from "@/components/organizer/events/UniversalEventWorkspaceNav";
import { EventPageHeader } from "@/components/organizer/events/EventWorkspaceHeader";

const STATUSES: Array<{ value: EventStatus; label: string }> = [
  { value: "DRAFT", label: "Draft" },
  { value: "PAUSED", label: "Paused" },
  { value: "COMPLETED", label: "Completed" },
  { value: "CANCELLED", label: "Cancelled" },
];

const EXHIBITION_STATUS: Record<"DRAFT" | "PUBLISHED" | "PAUSED" | "COMPLETED", "draft" | "live" | "paused" | "completed"> = {
  DRAFT: "draft",
  PUBLISHED: "live",
  PAUSED: "paused",
  COMPLETED: "completed",
};

function dateInput(value?: string | null) {
  return value ? new Date(value).toISOString().slice(0, 10) : "";
}

export default function EditEvent() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canUpdate = hasOrganizerPermission(user?.roles, "event:update");
  const { data: event, isLoading, isError, refetch } = useEvent(id);
  const { data: modules = [] } = useEventModules(id);
  const updateEvent = useUpdateEvent();
  // A checklist link (…/edit#field-venue) lands on that field once the form has rendered.
  useFieldFromHash(Boolean(event));
  const updateExhibition = useUpdateExhibition();

  const participantsEnabled = modules.some((module) =>
    module.enabled && ["PARTICIPANTS", "SPEAKERS", "SPONSORS", "PARTNERS", "VENDORS"].includes(module.moduleType)
  );

  const [form, setForm] = useState({
    title: "", description: "", categoryId: "", genreId: "", languageIds: [] as string[], attendanceMode: "IN_PERSON" as AttendanceMode, onlineJoinUrl: "", formatId: "", city: "", venue: "", venueId: null as string | null,
    startDate: "", endDate: "", startTime: "", endTime: "", visibility: "public" as "public" | "private",
    status: "DRAFT" as EventStatus, coverImageUrl: "", seoTitle: "", seoDescription: "", seoImageUrl: "",
    refundPolicy: "", refundCutoffHours: "", terms: "",
    ticketProcessingFeePaidBy: "organizer" as ProcessingFeePayer,
    stallProcessingFeePaidBy: "organizer" as ProcessingFeePayer,
  });

  useEffect(() => {
    if (!event) return;
    setForm({
      title: event.title ?? "",
      description: event.description ?? "",
      categoryId: event.category?.id ?? "",
      genreId: event.genreId ?? "",
      languageIds: (event.languages ?? []).map((language) => language.id),
      attendanceMode: event.attendanceMode ?? "IN_PERSON",
      onlineJoinUrl: event.onlineJoinUrl ?? "",
      formatId: event.formatId ?? "",
      city: event.city ?? "",
      venue: event.venue ?? "",
      venueId: event.venueId ?? null,
      startDate: dateInput(event.startDate),
      endDate: dateInput(event.endDate),
      startTime: event.startTime ?? "",
      endTime: event.endTime ?? "",
      visibility: event.visibility ?? "public",
      status: event.status,
      coverImageUrl: event.coverImageUrl ?? "",
      seoTitle: event.seoTitle ?? "",
      seoDescription: event.seoDescription ?? "",
      seoImageUrl: event.seoImageUrl ?? "",
      refundPolicy: event.refundPolicy ?? "",
      refundCutoffHours: event.refundCutoffHours === null || event.refundCutoffHours === undefined ? "" : String(event.refundCutoffHours),
      terms: event.terms ?? "",
      ticketProcessingFeePaidBy: event.ticketProcessingFeePaidBy ?? "organizer",
      stallProcessingFeePaidBy: event.stallProcessingFeePaidBy ?? "organizer",
    });
  }, [event]);

  // Genres of the chosen category; the Genre field shows only when it has some (standalone events only).
  const genres = useOrganizerEventGenres(form.categoryId || undefined).data?.categories ?? [];

  if (isLoading) return <LoadingState label="Loading event..." />;
  if (isError || !event) return <ErrorState title="Event not found" description="This event could not be loaded." onRetry={() => refetch()} />;

  const linkedExhibition = event.exhibition;
  // A standalone draft only needs a title to be saved; the server enforces the
  // full readiness rules when it is published. Anything already published (or
  // being published) stays strictly validated.
  const draftMode = !linkedExhibition && event.status === "DRAFT" && form.status === "DRAFT";
  const set = (key: "title" | "description" | "categoryId" | "city" | "venue" | "startDate" | "endDate" | "startTime" | "endTime" | "visibility" | "status" | "coverImageUrl" | "seoTitle" | "seoDescription" | "seoImageUrl" | "refundPolicy" | "refundCutoffHours" | "terms" | "ticketProcessingFeePaidBy" | "stallProcessingFeePaidBy", value: string) => setForm((current) => ({ ...current, [key]: value }));
  // Empty means no automatic cutoff; otherwise whole hours from 0 to 720 (30 days).
  const cutoffText = form.refundCutoffHours.trim();
  const refundCutoffHours = cutoffText === "" ? null : Number(cutoffText);
  const cutoffInvalid = refundCutoffHours !== null && (!Number.isInteger(refundCutoffHours) || refundCutoffHours < 0 || refundCutoffHours > 720);
  const cutoffChanged = !cutoffInvalid && refundCutoffHours !== (event.refundCutoffHours ?? null);
  const feeSettings = { ticketProcessingFeePaidBy: form.ticketProcessingFeePaidBy, stallProcessingFeePaidBy: form.stallProcessingFeePaidBy };
  const feeSettingsChanged =
    form.ticketProcessingFeePaidBy !== (event.ticketProcessingFeePaidBy ?? "organizer") ||
    form.stallProcessingFeePaidBy !== (event.stallProcessingFeePaidBy ?? "organizer");
  const seoChanged =
    form.seoTitle.trim() !== (event.seoTitle ?? "") ||
    form.seoDescription.trim() !== (event.seoDescription ?? "") ||
    form.seoImageUrl.trim() !== (event.seoImageUrl ?? "");
  const sellsStalls = Boolean(linkedExhibition) || event.eventType === "EXHIBITION";

  const submit = async () => {
    const online = !linkedExhibition && form.attendanceMode === "ONLINE";
    if (draftMode ? !form.title.trim() : (!form.title.trim() || (!online && (!form.city.trim() || !form.venue.trim())) || !form.startDate || !form.endDate)) {
      toast.error(draftMode ? "Give your event a title to save a draft" : online ? "Title, start date and end date are required" : "Title, city, venue, start date and end date are required");
      return;
    }
    if (form.startDate && form.startDate === form.endDate && form.startTime && form.endTime && form.endTime <= form.startTime) {
      toast.error("End time must be after the start time");
      return;
    }
    if (form.startDate && form.endDate && form.endDate < form.startDate) {
      toast.error("End date cannot be before start date");
      return;
    }
    if (cutoffInvalid) {
      toast.error("Refund cutoff must be a whole number of hours from 0 to 720");
      return;
    }

    if (linkedExhibition) {
      if (form.status === "CANCELLED") {
        toast.error("Cancel an event from its overview page, where you can see who gets refunded.");
        return;
      }

      try {
        // Fee settings live on the Event (they are not mirrored from the Exhibition), so they are saved there.
        // SEO details are Event-owned too (not mirrored from the Exhibition), so they are saved here as well.
        if (feeSettingsChanged || seoChanged || cutoffChanged) {
          await updateEvent.mutateAsync({ id: event.id, data: { ...feeSettings, refundCutoffHours, seoTitle: form.seoTitle.trim(), seoDescription: form.seoDescription.trim(), seoImageUrl: form.seoImageUrl.trim() } });
        }
        await updateExhibition.mutateAsync({
          id: linkedExhibition.id,
          name: form.title.trim(),
          description: form.description.trim(),
          category: event.category?.name ?? undefined,
          city: form.city.trim(),
          venue: form.venue.trim(),
          ...(form.venueId !== (event.venueId ?? null) ? { venueId: form.venueId } : {}),
          startDate: form.startDate,
          endDate: form.endDate,
          status: EXHIBITION_STATUS[form.status as keyof typeof EXHIBITION_STATUS],
          visibility: form.visibility,
          refundPolicy: form.refundPolicy.trim(),
          terms: form.terms.trim(),
        });

        toast.success("Exhibition event details updated");
        navigate(`/organizer/events/${event.id}`);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to update exhibition event");
      }
      return;
    }

    const savedLanguageIds = (event.languages ?? []).map((language) => language.id);
    const languagesChanged = form.languageIds.length !== savedLanguageIds.length || form.languageIds.some((id) => !savedLanguageIds.includes(id));

    updateEvent.mutate({
      id: event.id,
      data: {
        title: form.title.trim(),
        description: form.description.trim(),
        categoryId: form.categoryId || null,
        // Only when changed, so a genre an admin has since switched off never blocks saving other fields.
        ...(form.genreId !== (event.genreId ?? "") ? { genreId: form.genreId || null } : {}),
        // Only when changed, so a language an admin has since archived never blocks saving other fields.
        ...(languagesChanged ? { languageIds: form.languageIds } : {}),
        // Only when changed, so a format an admin has since archived never blocks saving other fields.
        ...(form.attendanceMode !== (event.attendanceMode ?? "IN_PERSON") ? { attendanceMode: form.attendanceMode } : {}),
        ...(form.onlineJoinUrl.trim() !== (event.onlineJoinUrl ?? "") ? { onlineJoinUrl: form.onlineJoinUrl.trim() } : {}),
        ...(form.formatId !== (event.formatId ?? "") ? { formatId: form.formatId || null } : {}),
        ...(form.status !== event.status ? { status: form.status } : {}),
        visibility: form.visibility,
        city: form.city.trim(),
        venue: form.venue.trim(),
        ...(form.venueId !== (event.venueId ?? null) ? { venueId: form.venueId } : {}),
        // A draft may have its dates cleared (sent as null); a blank input is never sent as "" (the API rejects it).
        ...(form.startDate ? { startDate: form.startDate } : draftMode ? { startDate: null } : {}),
        ...(form.endDate ? { endDate: form.endDate } : draftMode ? { endDate: null } : {}),
        startTime: form.startTime || null,
        endTime: form.endTime || null,
        coverImageUrl: form.coverImageUrl.trim(),
        seoTitle: form.seoTitle.trim(),
        seoDescription: form.seoDescription.trim(),
        seoImageUrl: form.seoImageUrl.trim(),
        refundPolicy: form.refundPolicy.trim(),
        refundCutoffHours,
        terms: form.terms.trim(),
        ...feeSettings,
      },
    }, {
      onSuccess: () => {
        toast.success(draftMode ? "Draft saved" : "Event updated");
        // Keep working on a draft: land on its overview, which shows what is left before publishing.
        navigate(draftMode ? `/organizer/events/${event.id}` : "/organizer/events");
      },
      onError: (error) => toast.error(error instanceof Error ? error.message : "Failed to update event"),
    });
  };

  const saving = updateEvent.isPending || updateExhibition.isPending;

  return <div className="space-y-6">
    <EventPageHeader event={event} section={linkedExhibition ? "Modules & settings" : "Edit event"} />

    <UniversalEventWorkspaceNav eventId={event.id} />

    <p className="text-sm text-muted-foreground">{linkedExhibition ? "Switch parts of the event on or off, set visibility, times, the payment fee and how it appears in search." : "Update the event details and lifecycle state."}</p>

    {linkedExhibition && <div className="rounded-lg border border-primary/20 bg-primary/5 px-4 py-3 text-sm">
      <p className="font-medium">Exhibition event</p>
      <p className="mt-1 text-muted-foreground">
        The cover image, refund policy, terms and add-ons are on the Details tab, and the public page is on Content. Name, dates and venue are the same details in both places: change them in either.
      </p>
    </div>}

    {participantsEnabled && <div className="flex flex-wrap gap-2">
      <Button asChild variant="outline"><Link to={`/organizer/events/${event.id}/participants`}>Manage Participants <ExternalLink className="ml-2 h-4 w-4" /></Link></Button>
    </div>}

    <EventModuleConfiguration eventId={event.id} />

    {!canUpdate && <div className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-warning-ink">
      You have view-only access to this event. Event changes require event update permission.
    </div>}

    <div className="rounded-xl border border-border bg-card p-6 space-y-6">
      <fieldset disabled={!canUpdate} className="contents">
        <div className="rounded-lg bg-muted/50 px-4 py-3 text-sm">
          <span className="font-medium">{eventTypeLabel(event.eventType)}</span> · Event ID {event.id}
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          <div id="field-title" className="space-y-2 md:col-span-2"><Label htmlFor="event-title">Event title *</Label><Input id="event-title" value={form.title} onChange={(e) => set("title", e.target.value)} maxLength={200} /></div>
          <div id="field-description" className="space-y-2 md:col-span-2"><Label htmlFor="event-description">Description</Label><Textarea id="event-description" value={form.description} onChange={(e) => set("description", e.target.value)} rows={5} maxLength={5000} /></div>
          <div className="grid gap-6 md:col-span-2 md:grid-cols-3">
            <div id="field-category" className="space-y-2"><Label htmlFor="event-category">Category</Label>
              {linkedExhibition
                ? <Input id="event-category" value={event.category?.name ?? ""} disabled aria-label="Exhibition category" />
                : <EventCategorySelector value={form.categoryId} onChange={(v) => setForm((current) => ({ ...current, categoryId: v, genreId: v === current.categoryId ? current.genreId : "" }))} allowNone placeholder="Search and select category" />}
            </div>
            {!linkedExhibition && genres.length > 0 && <div id="field-genre" className="space-y-2"><Label htmlFor="event-genre">Genre</Label>
              <Select value={form.genreId || "none"} onValueChange={(v) => setForm((current) => ({ ...current, genreId: v === "none" ? "" : v }))}>
                <SelectTrigger id="event-genre"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="none">No genre</SelectItem>{genres.map((genre) => <SelectItem key={genre.id} value={genre.id}>{genre.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>}
            <div className="space-y-2"><Label htmlFor="event-status">Status</Label>
              <Select value={form.status} onValueChange={(v) => set("status", v as EventStatus)}>
                <SelectTrigger id="event-status"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(linkedExhibition
                    ? [{ value: "PUBLISHED" as EventStatus, label: "Published" }, ...STATUSES.filter((status) => status.value !== "CANCELLED")]
                    // Cancelling refunds every order, so it is only offered from the event hub's "Cancel event and refund" dialog.
                    : (event.status === "PUBLISHED" ? [{ value: "PUBLISHED" as EventStatus, label: "Published" }, ...STATUSES] : STATUSES).filter((status) => status.value !== "CANCELLED" || event.status === "CANCELLED")
                  ).map((status) =>
                    <SelectItem key={status.value} value={status.value}>{status.label}</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2"><Label htmlFor="event-visibility">Visibility</Label><Select value={form.visibility} onValueChange={(v) => set("visibility", v as "public" | "private")}><SelectTrigger id="event-visibility"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="public">Public</SelectItem><SelectItem value="private">Private</SelectItem></SelectContent></Select></div>
          </div>
          {!linkedExhibition && <EventAttendanceFields attendanceMode={form.attendanceMode} onlineJoinUrl={form.onlineJoinUrl} onOnlineJoinUrlChange={(onlineJoinUrl) => setForm((current) => ({ ...current, onlineJoinUrl }))} formatId={form.formatId} existingFormat={event.format} onFormatIdChange={(formatId) => setForm((current) => ({ ...current, formatId }))}
            onAttendanceModeChange={(attendanceMode) => setForm((current) => ({ ...current, attendanceMode, ...(attendanceMode === "ONLINE" ? { city: "", venue: "", venueId: null } : {}) }))} />}
          {!linkedExhibition && <EventLanguagesField value={form.languageIds} onChange={(languageIds) => setForm((current) => ({ ...current, languageIds }))} existing={event.languages} />}
          {(linkedExhibition || form.attendanceMode !== "ONLINE") && <div id="field-city" className="contents"><CityPicker className="sm:col-span-2" idPrefix="event" required value={form.city} onChange={(city) => set("city", city)} /></div>}
          {(linkedExhibition || form.attendanceMode !== "ONLINE") && <div id="field-venue" className="contents"><VenuePicker className="md:col-span-2" idPrefix="event" required={!draftMode} venueId={form.venueId} venue={form.venue} onChange={(c) => setForm((f) => ({ ...f, venueId: c.venueId, venue: c.venue, city: c.city ?? f.city }))} /></div>}
          <div id="field-dates" className="grid gap-6 sm:grid-cols-2 md:col-span-2">
            <div className="space-y-2"><Label htmlFor="event-start-date">Start date *</Label><Input id="event-start-date" type="date" value={form.startDate} onChange={(e) => set("startDate", e.target.value)} /></div>
            <div className="space-y-2"><Label htmlFor="event-end-date">End date *</Label><Input id="event-end-date" type="date" value={form.endDate} onChange={(e) => set("endDate", e.target.value)} /></div>
          </div>
          <div className="grid gap-6 sm:grid-cols-2 md:col-span-2">
            <div className="space-y-2"><Label htmlFor="event-start-time">Start time</Label><Input id="event-start-time" type="time" value={form.startTime} onChange={(e) => set("startTime", e.target.value)} /></div>
            <div className="space-y-2"><Label htmlFor="event-end-time">End time</Label><Input id="event-end-time" type="time" value={form.endTime} onChange={(e) => set("endTime", e.target.value)} /></div>
          </div>

          {!linkedExhibition && <div id="field-cover" className="md:col-span-2"><EventImageField id="event-cover" label="Cover image" hint="The main picture on the event page and in listings. Upload one or paste a link." value={form.coverImageUrl} onChange={(url) => set("coverImageUrl", url)} disabled={!canUpdate} /></div>}

          <div className="md:col-span-2"><EventSeoSection values={{ seoTitle: form.seoTitle, seoDescription: form.seoDescription, seoImageUrl: form.seoImageUrl }} onChange={(seo) => setForm((f) => ({ ...f, ...seo }))} fallbackTitle={form.title} fallbackDescription={form.description} disabled={!canUpdate} /></div>

          <div className="md:col-span-2 rounded-xl border bg-muted/30 p-4 space-y-4">
            <div>
              <h2 className="font-semibold">Payment processing fee</h2>
              <p className="text-sm text-muted-foreground">
                The payment gateway charges about 2.36% on every paid order. Choose who pays it. If the buyer pays, checkout shows it as its own line and you receive the full price. Changes apply to new orders only.
              </p>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <ProcessingFeeSelect id="event-ticket-fee-payer" label="Visitor tickets" buyerLabel="Visitor pays" value={form.ticketProcessingFeePaidBy} onChange={(v) => set("ticketProcessingFeePaidBy", v)} />
              {sellsStalls && <ProcessingFeeSelect id="event-stall-fee-payer" label="Exhibitor stall bookings" buyerLabel="Exhibitor pays" value={form.stallProcessingFeePaidBy} onChange={(v) => set("stallProcessingFeePaidBy", v)} />}
            </div>
          </div>

          <div id="field-refund" className="space-y-2 md:col-span-2"><Label htmlFor="event-refund-policy">Refund policy</Label><Textarea id="event-refund-policy" value={form.refundPolicy} onChange={(e) => set("refundPolicy", e.target.value)} rows={3} /></div>
          <div className="space-y-2 md:col-span-2">
            <Label htmlFor="event-refund-cutoff">Stop refund requests before the event (hours)</Label>
            <Input id="event-refund-cutoff" type="number" inputMode="numeric" min={0} max={720} step={1} className="max-w-40" placeholder="No cutoff" value={form.refundCutoffHours} onChange={(e) => set("refundCutoffHours", e.target.value)} aria-invalid={cutoffInvalid || undefined} aria-describedby="event-refund-cutoff-help" />
            <p id="event-refund-cutoff-help" className={`text-xs ${cutoffInvalid ? "text-destructive" : "text-muted-foreground"}`}>{cutoffInvalid ? "Enter a whole number of hours from 0 to 720, or leave it empty." : "For example 48: visitors and exhibitors can't ask for a refund in the last 48 hours before the event starts. Leave empty to judge each request yourself. You can still refund anyone by hand."}</p>
          </div>
          <div className="space-y-2 md:col-span-2"><Label htmlFor="event-terms">Terms</Label><Textarea id="event-terms" value={form.terms} onChange={(e) => set("terms", e.target.value)} rows={3} /></div>
        </div>
      </fieldset>

      <div className="flex justify-between gap-3 border-t pt-5">
        <Button variant="outline" onClick={() => navigate(`/organizer/events/${event.id}`)}>Cancel</Button>
        {canUpdate ? <Button onClick={submit} disabled={saving}>{saving ? "Saving..." : draftMode ? "Save draft" : "Save changes"} <Check className="ml-2 h-4 w-4" /></Button> : <span className="self-center text-sm text-muted-foreground">View only</span>}
      </div>
    </div>
  </div>;
}

function ProcessingFeeSelect({ id, label, buyerLabel, value, onChange }: {
  id: string;
  label: string;
  buyerLabel: string;
  value: ProcessingFeePayer;
  onChange: (value: ProcessingFeePayer) => void;
}) {
  return <div className="space-y-2">
    <Label htmlFor={id}>{label}</Label>
    <Select value={value} onValueChange={(v) => onChange(v as ProcessingFeePayer)}>
      <SelectTrigger id={id}><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value="organizer">I pay it (buyer sees one price)</SelectItem>
        <SelectItem value="buyer">{buyerLabel} (shown as a separate line)</SelectItem>
      </SelectContent>
    </Select>
  </div>;
}
