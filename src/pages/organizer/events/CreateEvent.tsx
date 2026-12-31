import { useState } from "react";
import { useDefaultCity } from "@/hooks/organizer/useDefaultCity";
import { CityPicker } from "@/components/ui/city-picker";
import { PageHeader } from "@/components/ui/page-header";
import { PlanFullNotice } from "@/components/organizer/PlanFullNotice";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, ArrowRight, Calendar, Check, Ticket, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { useCreateEvent, type EventType } from "@/hooks/useEvents";
import { EventImageField } from "@/components/events/EventImageField";
import { EventSeoSection } from "@/components/events/EventSeoSection";
import { VenuePicker } from "@/components/venue/VenuePicker";
import EventCategorySelector from "@/components/events/EventCategorySelector";
import { EventLanguagesField } from "@/components/events/EventLanguagesField";
import { EventAttendanceFields } from "@/components/events/EventAttendanceFields";
import type { AttendanceMode } from "@/lib/attendanceMode";
import { useOrganizerEventGenres } from "@/hooks/platform/usePlatformAdmin";

const EVENT_TYPES: Array<{ value: Exclude<EventType, "EXHIBITION">; label: string; description: string; icon: typeof Calendar }> = [
  { value: "CONFERENCE", label: "Conference", description: "Multi-session professional or industry event.", icon: Users },
  { value: "WORKSHOP", label: "Workshop", description: "Hands-on learning or training experience.", icon: Ticket },
  { value: "SEMINAR", label: "Seminar", description: "Talks, presentations, and knowledge sharing.", icon: Calendar },
  { value: "CONCERT", label: "Concert", description: "Live music and performance events.", icon: Calendar },
  { value: "FESTIVAL", label: "Festival", description: "Public celebrations and multi-activity events.", icon: Calendar },
  { value: "SPORTS", label: "Sports", description: "Matches, tournaments, and sporting events.", icon: Users },
  { value: "COMMUNITY", label: "Community", description: "Local, social, and community-led events.", icon: Users },
  { value: "OTHER", label: "Other", description: "An event that does not fit another type.", icon: Calendar },
];

export default function CreateEvent() {
  const navigate = useNavigate(); const createEvent = useCreateEvent();
  const [categoryCount, setCategoryCount] = useState<number | null>(null);
  const [step, setStep] = useState<"type" | "details">("type");
  const [eventType, setEventType] = useState<Exclude<EventType, "EXHIBITION"> | null>(null);
  const [form, setForm] = useState({ title: "", description: "", categoryId: "", genreId: "", languageIds: [] as string[], attendanceMode: "IN_PERSON" as AttendanceMode, onlineJoinUrl: "", formatId: "", city: "", venue: "", venueId: null as string | null, startDate: "", endDate: "", startTime: "", endTime: "", visibility: "public" as "public" | "private", coverImageUrl: "", seoTitle: "", seoDescription: "", seoImageUrl: "" });

  useDefaultCity(form.city, (city) => setForm((f) => (f.city ? f : { ...f, city })));
  const categoryRequired = categoryCount !== null && categoryCount > 0;
  // Genres of the chosen category; the Genre field shows only when it has some.
  const genres = useOrganizerEventGenres(form.categoryId || undefined).data?.categories ?? [];
  const [titleMissing, setTitleMissing] = useState(false);
  const chooseType = (type: Exclude<EventType, "EXHIBITION">) => { setEventType(type); setStep("details"); };
  const submit = () => {
    if (!eventType) return;
    // A draft can be saved with just a title; the rest is completed later and
    // enforced by the server when the event is published.
    if (!form.title.trim()) { setTitleMissing(true); document.getElementById("event-title")?.focus(); toast.error("Give your event a title to save a draft"); return; }
    if (form.startDate && form.startDate === form.endDate && form.startTime && form.endTime && form.endTime <= form.startTime) { toast.error("End time must be after the start time"); return; }
    if (form.startDate && form.endDate && form.endDate < form.startDate) { toast.error("End date cannot be before start date"); return; }
    createEvent.mutate({ eventType, title: form.title.trim(), description: form.description.trim() || undefined, categoryId: form.categoryId || undefined, genreId: form.genreId || undefined, languageIds: form.languageIds.length ? form.languageIds : undefined, attendanceMode: form.attendanceMode, ...(form.attendanceMode !== "IN_PERSON" && form.onlineJoinUrl.trim() ? { onlineJoinUrl: form.onlineJoinUrl.trim() } : {}), formatId: form.formatId || undefined,
      city: form.city.trim() || undefined, venue: form.venue.trim() || undefined, venueId: form.venueId ?? undefined, startDate: form.startDate || undefined, endDate: form.endDate || undefined, startTime: form.startTime || undefined, endTime: form.endTime || undefined, visibility: form.visibility, status: "DRAFT",
      coverImageUrl: form.coverImageUrl || undefined, seoTitle: form.seoTitle.trim() || undefined, seoDescription: form.seoDescription.trim() || undefined, seoImageUrl: form.seoImageUrl || undefined }, {
      onSuccess: (event) => { toast.success("Draft saved. You can finish it any time from My Events."); navigate(`/organizer/events/${event.id}`); },
      onError: (error) => toast.error(error instanceof Error ? error.message : "Failed to create event"),
    });
  };

  return <div className="space-y-6">
    <div className="flex items-center gap-4"><Button variant="ghost" size="icon" onClick={() => navigate("/organizer/events")} aria-label="Back to events"><ArrowLeft className="h-5 w-5" /></Button>
      <PageHeader title="Create event" description="Choose a type, then add the shared event details." />
    </div>
    <PlanFullNotice />
    {step === "type" ? <div className="space-y-5">
      <div><h2 className="text-lg font-semibold">What are you organizing?</h2><p className="text-sm text-muted-foreground">Choose the event type. Exhibitions also get applications, a floor plan and stall booking.</p></div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <button type="button" onClick={() => navigate("/organizer/exhibitions/new")} className="flex flex-col items-start rounded-xl border border-primary/40 bg-primary/5 p-5 text-left transition hover:border-primary focus:outline-none focus:ring-2 focus:ring-primary">
          <Calendar className="mb-3 h-6 w-6 text-primary" /><h3 className="font-semibold">Exhibition</h3><p className="mt-1 text-sm text-muted-foreground">Stalls, exhibitors, floor plans, tickets, and check-in.</p>
          <span className="mt-4 inline-flex items-center text-sm font-medium text-primary">Create an exhibition <ArrowRight className="ml-1 h-4 w-4" /></span>
        </button>
        {EVENT_TYPES.map((type) => { const Icon = type.icon; return <button key={type.value} type="button" onClick={() => chooseType(type.value)}
          className="flex flex-col items-start rounded-xl border border-border bg-card p-5 text-left transition hover:border-primary/50 focus:outline-none focus:ring-2 focus:ring-primary">
          <Icon className="mb-3 h-6 w-6 text-primary" /><h3 className="font-semibold">{type.label}</h3><p className="mt-1 text-sm text-muted-foreground">{type.description}</p></button>; })}
      </div>
    </div> : <div className="space-y-6 rounded-xl border border-border bg-card p-6">
      <div className="flex items-center justify-between"><div><p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Event type</p>
        <h2 className="text-lg font-semibold">{EVENT_TYPES.find((type) => type.value === eventType)?.label}</h2></div>
        <Button variant="outline" onClick={() => setStep("type")}><ArrowLeft className="mr-2 h-4 w-4" />Change type</Button></div>
      <div className="grid gap-6 md:grid-cols-2">
        <div className="space-y-2 md:col-span-2"><Label htmlFor="event-title">Event title *</Label><Input id="event-title" autoFocus value={form.title} onChange={(e) => { setTitleMissing(false); setForm({ ...form, title: e.target.value }); }} aria-invalid={titleMissing || undefined} aria-describedby={titleMissing ? "event-title-error" : undefined} placeholder="e.g. Ahmedabad Tech Summit 2026" />{titleMissing && <p id="event-title-error" className="text-sm text-destructive">Give your event a title</p>}</div>
        <div className="space-y-2 md:col-span-2"><Label htmlFor="event-description">Description</Label><Textarea id="event-description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={4} placeholder="Describe what visitors can expect..." /></div>
        <div className="grid gap-6 md:col-span-2 md:grid-cols-2">
          <div className="space-y-2"><Label htmlFor="event-category">Category</Label><EventCategorySelector value={form.categoryId} onChange={(value) => setForm({ ...form, categoryId: value, genreId: value === form.categoryId ? form.genreId : "" })} onTotalChange={setCategoryCount} allowNone={!categoryRequired} placeholder="Search and select category" /></div>
          {genres.length > 0 && <div className="space-y-2"><Label htmlFor="event-genre">Genre</Label><Select value={form.genreId || "none"} onValueChange={(value) => setForm({ ...form, genreId: value === "none" ? "" : value })}><SelectTrigger id="event-genre"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">No genre</SelectItem>{genres.map((genre) => <SelectItem key={genre.id} value={genre.id}>{genre.name}</SelectItem>)}</SelectContent></Select></div>}
          <div className="space-y-2"><Label htmlFor="event-visibility">Visibility</Label><Select value={form.visibility} onValueChange={(value: "public" | "private") => setForm({ ...form, visibility: value })}><SelectTrigger id="event-visibility"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="public">Public</SelectItem><SelectItem value="private">Private</SelectItem></SelectContent></Select></div>
        </div>
        <EventAttendanceFields attendanceMode={form.attendanceMode} onlineJoinUrl={form.onlineJoinUrl} onOnlineJoinUrlChange={(onlineJoinUrl) => setForm({ ...form, onlineJoinUrl })} formatId={form.formatId} onFormatIdChange={(formatId) => setForm({ ...form, formatId })}
          onAttendanceModeChange={(attendanceMode) => setForm({ ...form, attendanceMode, ...(attendanceMode === "ONLINE" ? { city: "", venue: "", venueId: null } : {}) })} />
        <EventLanguagesField value={form.languageIds} onChange={(languageIds) => setForm({ ...form, languageIds })} />
        {form.attendanceMode !== "ONLINE" && <>
          <CityPicker className="md:col-span-2" idPrefix="event" value={form.city} onChange={(city) => setForm({ ...form, city })} />
          <VenuePicker className="md:col-span-2" idPrefix="event" venueId={form.venueId} venue={form.venue} onChange={(c) => setForm((f) => ({ ...f, venueId: c.venueId, venue: c.venue, city: c.city ?? f.city }))} />
        </>}
        <div className="grid gap-6 sm:grid-cols-2 md:col-span-2">
          <div className="space-y-2"><Label htmlFor="event-start-date">Start date</Label><Input id="event-start-date" type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} /></div>
          <div className="space-y-2"><Label htmlFor="event-end-date">End date</Label><Input id="event-end-date" type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} /></div>
        </div>
        <div className="grid gap-6 sm:grid-cols-2 md:col-span-2">
          <div className="space-y-2"><Label htmlFor="event-start-time">Start time</Label><Input id="event-start-time" type="time" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} /></div>
          <div className="space-y-2"><Label htmlFor="event-end-time">End time</Label><Input id="event-end-time" type="time" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} /></div>
        </div>
        <div className="md:col-span-2"><EventImageField id="event-cover" label="Cover image" hint="The main picture on the event page and in listings. Upload one or paste a link." value={form.coverImageUrl} onChange={(url) => setForm((f) => ({ ...f, coverImageUrl: url }))} /></div>
        <div className="md:col-span-2"><EventSeoSection values={{ seoTitle: form.seoTitle, seoDescription: form.seoDescription, seoImageUrl: form.seoImageUrl }} onChange={(seo) => setForm((f) => ({ ...f, ...seo }))} fallbackTitle={form.title} fallbackDescription={form.description} /></div>
      </div>
      <div className="flex justify-between gap-3 border-t pt-5"><Button variant="outline" onClick={() => setStep("type")}><ArrowLeft className="mr-2 h-4 w-4" />Back</Button>
        <Button onClick={submit} disabled={createEvent.isPending}>{createEvent.isPending ? "Saving..." : "Save draft"} <Check className="ml-2 h-4 w-4" /></Button></div>
      <p className="text-xs text-muted-foreground">Only the title is needed to save a draft. To publish, an event needs a title, start and end date, venue and city.</p>
    </div>}
  </div>;
}
