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
import { useEvent, useEventModules, useUpdateEvent, type ProcessingFeePayer } from "@/hooks/useEvents";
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
    coverImageUrl: "", seoTitle: "", seoDescription: "", seoImageUrl: "",
    refundPolicy: "", refundCutoffHours: "", ageLimit: "", transitInfo: "", parkingInfo: "", terms: "",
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
      coverImageUrl: event.coverImageUrl ?? "",
      seoTitle: event.seoTitle ?? "",
      seoDescription: event.seoDescription ?? "",
      seoImageUrl: event.seoImageUrl ?? "",
      refundPolicy: event.refundPolicy ?? "",
      refundCutoffHours: event.refundCutoffHours === null || event.refundCutoffHours === undefined ? "" : String(event.refundCutoffHours),
      ageLimit: event.ageLimit === null || event.ageLimit === undefined ? "" : String(event.ageLimit),
      transitInfo: event.transitInfo ?? "",
      parkingInfo: event.parkingInfo ?? "",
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
  const draftMode = !linkedExhibition && event.status === "DRAFT";
  const set = (key: "title" | "description" | "categoryId" | "city" | "venue" | "startDate" | "endDate" | "startTime" | "endTime" | "visibility" | "coverImageUrl" | "seoTitle" | "seoDescription" | "seoImageUrl" | "refundPolicy" | "refundCutoffHours" | "ageLimit" | "transitInfo" | "parkingInfo" | "terms" | "ticketProcessingFeePaidBy" | "stallProcessingFeePaidBy", value: string) => setForm((current) => ({ ...current, [key]: value }));
  // Empty means no automatic cutoff; otherwise whole hours from 0 to 720 (30 days).
  const cutoffText = form.refundCutoffHours.trim();
  const refundCutoffHours = cutoffText === "" ? null : Number(cutoffText);
  const cutoffInvalid = refundCutoffHours !== null && (!Number.isInteger(refundCutoffHours) || refundCutoffHours < 0 || refundCutoffHours > 720);
  const cutoffChanged = !cutoffInvalid && refundCutoffHours !== (event.refundCutoffHours ?? null);
  // Empty means no age limit; otherwise the minimum age in whole years from 1 to 21 ("18" shows as 18+).
  const ageText = form.ageLimit.trim();
  const ageLimit = ageText === "" ? null : Number(ageText);
  const ageInvalid = ageLimit !== null && (!Number.isInteger(ageLimit) || ageLimit < 1 || ageLimit > 21);
  const ageChanged = !ageInvalid && ageLimit !== (event.ageLimit ?? null);
  const feeSettings = { ticketProcessingFeePaidBy: form.ticketProcessingFeePaidBy, stallProcessingFeePaidBy: form.stallProcessingFeePaidBy };
  const feeSettingsChanged =
    form.ticketProcessingFeePaidBy !== (event.ticketProcessingFeePaidBy ?? "organizer") ||
    form.stallProcessingFeePaidBy !== (event.stallProcessingFeePaidBy ?? "organizer");
  const seoChanged =
    form.seoTitle.trim() !== (event.seoTitle ?? "") ||
    form.seoDescription.trim() !== (event.seoDescription ?? "") ||
    form.seoImageUrl.trim() !== (event.seoImageUrl ?? "");
  const sellsStalls = Boolean(linkedExhibition) || event.eventType === "EXHIBITION";

  // An exhibition keeps its name, place, dates, cover and policies on its Details tab; only the rest is here.
  const submitExhibitionSettings = async () => {
    if (event.startDate && event.startDate === event.endDate && form.startTime && form.endTime && form.endTime <= form.startTime) {
      toast.error("End time must be after the start time");
      return;
    }
    if (cutoffInvalid) {
      toast.error("Refund cutoff must be a whole number of hours from 0 to 720");
      return;
    }
    if (ageInvalid) {
      toast.error("Age limit must be a whole number from 1 to 21");
      return;
    }
    const timesChanged = form.startTime !== (event.startTime ?? "") || form.endTime !== (event.endTime ?? "");
    const transitInfo = form.transitInfo.trim() || null;
    const parkingInfo = form.parkingInfo.trim() || null;
    const gettingThereChanged = transitInfo !== (event.transitInfo ?? null) || parkingInfo !== (event.parkingInfo ?? null);
    try {
      if (feeSettingsChanged || seoChanged || cutoffChanged || ageChanged || timesChanged || gettingThereChanged) {
        await updateEvent.mutateAsync({ id: event.id, data: { ...feeSettings, refundCutoffHours, ageLimit, transitInfo, parkingInfo, startTime: form.startTime || null, endTime: form.endTime || null, seoTitle: form.seoTitle.trim(), seoDescription: form.seoDescription.trim(), seoImageUrl: form.seoImageUrl.trim() } });
      }
      if (form.visibility !== event.visibility) await updateExhibition.mutateAsync({ id: linkedExhibition!.id, visibility: form.visibility });
      toast.success("Settings saved");
      navigate(`/organizer/events/${event.id}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to save settings");
    }
  };

  const submit = async () => {
    if (linkedExhibition) return submitExhibitionSettings();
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
    if (ageInvalid) {
      toast.error("Age limit must be a whole number from 1 to 21");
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
        ageLimit,
        transitInfo: form.transitInfo.trim() || null,
        parkingInfo: form.parkingInfo.trim() || null,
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
    <EventPageHeader event={event} section={linkedExhibition ? "Features & settings" : "Edit event"} />

    <UniversalEventWorkspaceNav eventId={event.id} />

    <p className="text-sm text-muted-foreground">{linkedExhibition ? "Switch parts of the event on or off, set visibility, times, the payment fee and how it appears in search." : "Update the event details. Publish, pause or cancel from the overview."}</p>

    {linkedExhibition && <div className="rounded-lg border border-primary/20 bg-primary/5 px-4 py-3 text-sm">
      <p className="font-medium">Exhibition event</p>
      <p className="mt-1 text-muted-foreground">
        Name, description, category, venue, dates, cover image, refund policy and terms are on the <Link className="font-medium text-primary underline" to={`/organizer/exhibitions/${linkedExhibition.id}/details`}>Event page tab</Link>. Publish, pause or cancel from the overview.
      </p>
    </div>}

    {participantsEnabled && !linkedExhibition && <div className="flex flex-wrap gap-2">
      <Button asChild variant="outline"><Link to={`/organizer/events/${event.id}/participants`}>Manage Participants <ExternalLink className="ml-2 h-4 w-4" /></Link></Button>
    </div>}

    <EventModuleConfiguration eventId={event.id} />

    {!canUpdate && <div className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-warning-ink">
      You have view-only access to this event. Event changes require event update permission.
    </div>}

    <div className="rounded-xl border border-border bg-card p-6 space-y-6">
      <fieldset disabled={!canUpdate} className="contents">
        {!linkedExhibition && <div className="rounded-lg bg-muted/50 px-4 py-3 text-sm">
          <span className="font-medium">{eventTypeLabel(event.eventType)}</span> · Event ID {event.id}
        </div>}
        {linkedExhibition && <h2 className="text-lg font-semibold">Visibility and times</h2>}

        <div className="grid gap-6 md:grid-cols-2">
          {!linkedExhibition && <>
          <div id="field-title" className="space-y-2 md:col-span-2"><Label htmlFor="event-title">Event title *</Label><Input id="event-title" value={form.title} onChange={(e) => set("title", e.target.value)} maxLength={200} /></div>
          <div id="field-description" className="space-y-2 md:col-span-2"><Label htmlFor="event-description">Description</Label><Textarea id="event-description" value={form.description} onChange={(e) => set("description", e.target.value)} rows={5} maxLength={5000} /></div>
          </>}
          <div className="grid gap-6 md:col-span-2 md:grid-cols-3">
            {!linkedExhibition && <div id="field-category" className="space-y-2"><Label htmlFor="event-category">Category</Label>
              <EventCategorySelector value={form.categoryId} onChange={(v) => setForm((current) => ({ ...current, categoryId: v, genreId: v === current.categoryId ? current.genreId : "" }))} allowNone placeholder="Search and select category" />
            </div>}
            {!linkedExhibition && genres.length > 0 && <div id="field-genre" className="space-y-2"><Label htmlFor="event-genre">Genre</Label>
              <Select value={form.genreId || "none"} onValueChange={(v) => setForm((current) => ({ ...current, genreId: v === "none" ? "" : v }))}>
                <SelectTrigger id="event-genre"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="none">No genre</SelectItem>{genres.map((genre) => <SelectItem key={genre.id} value={genre.id}>{genre.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>}
            <div className="space-y-2"><Label htmlFor="event-visibility">Visibility</Label><Select value={form.visibility} onValueChange={(v) => set("visibility", v as "public" | "private")}><SelectTrigger id="event-visibility"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="public">Public</SelectItem><SelectItem value="private">Private</SelectItem></SelectContent></Select></div>
          </div>
          {!linkedExhibition && <EventAttendanceFields attendanceMode={form.attendanceMode} onlineJoinUrl={form.onlineJoinUrl} onOnlineJoinUrlChange={(onlineJoinUrl) => setForm((current) => ({ ...current, onlineJoinUrl }))} formatId={form.formatId} existingFormat={event.format} onFormatIdChange={(formatId) => setForm((current) => ({ ...current, formatId }))}
            onAttendanceModeChange={(attendanceMode) => setForm((current) => ({ ...current, attendanceMode, ...(attendanceMode === "ONLINE" ? { city: "", venue: "", venueId: null } : {}) }))} />}
          {!linkedExhibition && <EventLanguagesField value={form.languageIds} onChange={(languageIds) => setForm((current) => ({ ...current, languageIds }))} existing={event.languages} />}
          <div className="space-y-2 md:col-span-2">
            <Label htmlFor="event-age-limit">Age limit (minimum age)</Label>
            <Input id="event-age-limit" type="number" inputMode="numeric" min={1} max={21} step={1} className="max-w-40" placeholder="No limit" value={form.ageLimit} onChange={(e) => set("ageLimit", e.target.value)} aria-invalid={ageInvalid || undefined} aria-describedby="event-age-limit-help" />
            <p id="event-age-limit-help" className={`text-xs ${ageInvalid ? "text-destructive" : "text-muted-foreground"}`}>{ageInvalid ? "Enter a whole number from 1 to 21, or leave it empty." : "For example 18: the event page shows 18+. Leave empty if there is no age limit."}</p>
          </div>
          {!linkedExhibition && form.attendanceMode !== "ONLINE" && <div id="field-city" className="contents"><CityPicker className="sm:col-span-2" idPrefix="event" required value={form.city} onChange={(city) => set("city", city)} /></div>}
          {!linkedExhibition && form.attendanceMode !== "ONLINE" && <div id="field-venue" className="contents"><VenuePicker className="md:col-span-2" idPrefix="event" required={!draftMode} venueId={form.venueId} venue={form.venue} onChange={(c) => setForm((f) => ({ ...f, venueId: c.venueId, venue: c.venue, city: c.city ?? f.city }))} /></div>}
          {form.attendanceMode !== "ONLINE" && <div className="grid gap-6 sm:grid-cols-2 md:col-span-2">
            <div className="space-y-2">
              <Label htmlFor="event-transit-info">Public transport</Label>
              <Textarea id="event-transit-info" rows={3} maxLength={300} placeholder="Nearest metro: MG Road (Purple line), exit 2, 5 min walk" value={form.transitInfo} onChange={(e) => set("transitInfo", e.target.value)} aria-describedby="event-transit-info-help" />
              <p id="event-transit-info-help" className="text-xs text-muted-foreground">Shown under Getting there on the event page. Leave empty to hide it.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="event-parking-info">Parking</Label>
              <Textarea id="event-parking-info" rows={3} maxLength={300} placeholder="Free parking in the basement, enter from Gate 2" value={form.parkingInfo} onChange={(e) => set("parkingInfo", e.target.value)} aria-describedby="event-parking-info-help" />
              <p id="event-parking-info-help" className="text-xs text-muted-foreground">Shown under Getting there on the event page. Leave empty to hide it.</p>
            </div>
          </div>}
          {!linkedExhibition && <div id="field-dates" className="grid gap-6 sm:grid-cols-2 md:col-span-2">
            <div className="space-y-2"><Label htmlFor="event-start-date">Start date *</Label><Input id="event-start-date" type="date" value={form.startDate} onChange={(e) => set("startDate", e.target.value)} /></div>
            <div className="space-y-2"><Label htmlFor="event-end-date">End date *</Label><Input id="event-end-date" type="date" value={form.endDate} onChange={(e) => set("endDate", e.target.value)} /></div>
          </div>}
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

          {!linkedExhibition && <div id="field-refund" className="space-y-2 md:col-span-2"><Label htmlFor="event-refund-policy">Refund policy</Label><Textarea id="event-refund-policy" value={form.refundPolicy} onChange={(e) => set("refundPolicy", e.target.value)} rows={3} /></div>}
          {linkedExhibition && <h2 className="-mb-3 text-lg font-semibold md:col-span-2">Refunds</h2>}
          <div className="space-y-2 md:col-span-2">
            <Label htmlFor="event-refund-cutoff">Stop refund requests before the event (hours)</Label>
            <Input id="event-refund-cutoff" type="number" inputMode="numeric" min={0} max={720} step={1} className="max-w-40" placeholder="No cutoff" value={form.refundCutoffHours} onChange={(e) => set("refundCutoffHours", e.target.value)} aria-invalid={cutoffInvalid || undefined} aria-describedby="event-refund-cutoff-help" />
            <p id="event-refund-cutoff-help" className={`text-xs ${cutoffInvalid ? "text-destructive" : "text-muted-foreground"}`}>{cutoffInvalid ? "Enter a whole number of hours from 0 to 720, or leave it empty." : "For example 48: visitors and exhibitors can't ask for a refund in the last 48 hours before the event starts. Leave empty to judge each request yourself. You can still refund anyone by hand."}</p>
          </div>
          {!linkedExhibition && <div className="space-y-2 md:col-span-2"><Label htmlFor="event-terms">Terms</Label><Textarea id="event-terms" value={form.terms} onChange={(e) => set("terms", e.target.value)} rows={3} /></div>}
        </div>
      </fieldset>

      <div className="flex justify-between gap-3 border-t pt-5">
        <Button variant="outline" onClick={() => navigate(`/organizer/events/${event.id}`)}>Cancel</Button>
        {canUpdate ? <Button onClick={submit} disabled={saving}>{saving ? "Saving..." : draftMode ? "Save draft" : "Save changes"} <Check className="ml-2 h-4 w-4" /></Button> : <span className="self-center text-sm text-muted-foreground">View only</span>}
      </div>
    </div>

    {linkedExhibition && <div className="rounded-xl border border-border bg-card p-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h2 className="font-semibold">Pause or cancel</h2>
        <p className="text-sm text-muted-foreground">Unpublish, pause, complete or cancel from the overview's More actions. You see who is affected before anything happens.</p>
      </div>
      <Button asChild variant="outline"><Link to={`/organizer/events/${event.id}`}>Go to overview</Link></Button>
    </div>}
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
