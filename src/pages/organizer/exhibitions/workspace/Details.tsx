import EventCategorySelector from "@/components/events/EventCategorySelector";
import { useEffect, useRef, useState } from "react";
import { CityPicker } from "@/components/ui/city-picker";
import { useOutletContext } from "react-router-dom";
import { useFieldFromHash } from "@/hooks/useFieldFromHash";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { EventImageField } from "@/components/events/EventImageField";
import { VenuePicker } from "@/components/venue/VenuePicker";
import { useEvent } from "@/hooks/useEvents";
import { useUpdateExhibition } from "@/hooks/exhibitor/useExhibitions";
import type { ExhibitionStatus } from "@/types/exhibitor";
import type { EventWorkspaceContext } from "@/components/organizer/exhibitions/EventWorkspaceLayout";
import { ExhibitionAddOnsDialog } from "@/components/organizer/stalls/ExhibitionAddOnsDialog";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import { PackagePlus } from "lucide-react";
import EventPromoCodes from "@/components/events/EventPromoCodes";

const statusLabels: Record<ExhibitionStatus, string> = {
  draft: "Draft",
  live: "Live",
  paused: "Paused",
  completed: "Completed",
  cancelled: "Cancelled",
};

export default function Details() {
  const { exhibition, canEdit } = useOutletContext<EventWorkspaceContext>();
  const updateExhibition = useUpdateExhibition();
  const { user } = useAuth();
  // UI gating only; the add-on API checks stall:manage itself.
  const canManageAddOns = hasOrganizerPermission(user?.roles, "stall:manage");
  // Promo codes belong to the linked Event and are managed with ticket permissions.
  const canManagePromoCodes = hasOrganizerPermission(user?.roles, "ticketType:manage");
  const [addOnsOpen, setAddOnsOpen] = useState(false);
  useFieldFromHash(true);
  // The saved-venue link lives on the linked Event.
  const { data: linkedEvent } = useEvent(exhibition.eventId ?? undefined);
  const savedVenueId = linkedEvent?.venueId ?? null;
  const [venueId, setVenueId] = useState<string | null>(null);
  useEffect(() => { setVenueId(savedVenueId); }, [savedVenueId]);

  const fromExhibition = () => ({
    name: exhibition.name,
    category: exhibition.category ?? "",
    description: exhibition.description ?? "",
    venue: exhibition.venue ?? "",
    city: exhibition.city ?? "",
    startDate: exhibition.startDate?.slice(0, 10) ?? "",
    endDate: exhibition.endDate?.slice(0, 10) ?? "",
    status: exhibition.status,
    refundPolicy: exhibition.refundPolicy ?? "",
    terms: exhibition.terms ?? "",
  });
  const [settings, setSettings] = useState(fromExhibition);
  // What the form was last filled from. A reload of the exhibition (saving the cover, another tab, refocusing the
  // window) refills the form only when nothing has been typed since, so unsaved edits are never lost.
  const savedRef = useRef(settings);
  const isDirty = JSON.stringify(settings) !== JSON.stringify(savedRef.current) || venueId !== savedVenueId;

  useEffect(() => {
    const next = fromExhibition();
    // Compare with the values the form was filled from before this reload. The updater runs later, so read them now.
    const previous = JSON.stringify(savedRef.current);
    savedRef.current = next;
    setSettings((current) => (JSON.stringify(current) === previous ? next : current));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fromExhibition only reads `exhibition`
  }, [exhibition]);

  const handleSaveSettings = () => {
    if (!settings.name.trim()) {
      toast.error("Exhibition name is required");
      return;
    }
    if (settings.startDate && settings.endDate && settings.endDate < settings.startDate) {
      toast.error("End date must be after the start date");
      return;
    }

    // Cancelled is terminal and only set by the cancel flow; never send it back.
    const { status, ...rest } = settings;
    updateExhibition.mutate(
      { id: exhibition.id, ...rest, ...(venueId !== savedVenueId ? { venueId } : {}), ...(exhibition.eventId || status === "cancelled" ? {} : { status }) },
      {
        onSuccess: () => toast.success("Exhibition updated"),
        onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to update exhibition"),
      }
    );
  };

  // The cover saves as soon as it changes (as the old upload button did), so there is no unsaved image to lose.
  const [cover, setCover] = useState(exhibition.coverImageUrl ?? "");
  useEffect(() => { setCover(exhibition.coverImageUrl ?? ""); }, [exhibition.coverImageUrl]);
  const saveCover = (url: string) => {
    const previous = cover;
    setCover(url);
    updateExhibition.mutate({ id: exhibition.id, coverImageUrl: url }, {
      onSuccess: () => toast.success(url ? "Cover image saved" : "Cover image removed"),
      onError: (err) => { setCover(previous); toast.error(err instanceof Error ? err.message : "Could not save the cover image"); },
    });
  };

  return (
    <div className="space-y-6">
    <div className="bg-card border border-border rounded-xl p-6 space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div id="field-title" className="space-y-2 md:col-span-2">
          <Label htmlFor="exhibition-name">Exhibition name</Label>
          <Input
            id="exhibition-name"
            value={settings.name}
            onChange={(e) => setSettings({ ...settings, name: e.target.value })}
            disabled={!canEdit}
          />
        </div>
        <div id="field-category" className="space-y-2">
          <Label htmlFor="exhibition-category">Category</Label>
          <EventCategorySelector
            id="exhibition-category"
            valueBy="name"
            value={settings.category}
            onChange={(category) => setSettings({ ...settings, category })}
            disabled={!canEdit}
          />
        </div>
        {!exhibition.eventId && <div className="space-y-2">
          <Label htmlFor="exhibition-status">Status</Label>
          <Select
            value={settings.status}
            onValueChange={(v) => setSettings({ ...settings, status: v as ExhibitionStatus })}
            disabled={!canEdit || settings.status === "cancelled"}
          >
            <SelectTrigger id="exhibition-status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(statusLabels).filter(([value]) => value !== "cancelled" || settings.status === "cancelled").map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>}
        <div id="field-description" className="space-y-2 md:col-span-2">
          <Label htmlFor="exhibition-description">Description</Label>
          <Textarea
            id="exhibition-description"
            rows={3}
            value={settings.description}
            onChange={(e) => setSettings({ ...settings, description: e.target.value })}
            disabled={!canEdit}
          />
        </div>

        {(canEdit || cover) && <div id="field-cover" className="md:col-span-2">
          <EventImageField
            id="details-cover"
            label="Cover image"
            hint="Shown on the event card and detail page. Visitors see this before anything else. Changes here save straight away."
            value={cover}
            onChange={(url) => void saveCover(url)}
            disabled={!canEdit}
            saving={updateExhibition.isPending}
            uploadedMessage="Cover image uploaded"
          />
        </div>}

        <div id="field-city" className="contents"><CityPicker idPrefix="details" disabled={!canEdit} value={settings.city} onChange={(city) => setSettings({ ...settings, city })} /></div>
        <div id="field-venue" className="contents"><VenuePicker
          idPrefix="details"
          disabled={!canEdit}
          venueId={venueId}
          venue={settings.venue}
          onChange={(c) => { setVenueId(c.venueId); setSettings((cur) => ({ ...cur, venue: c.venue, city: c.city ?? cur.city })); }}
        /></div>
        <div id="field-dates" className="contents">
        <div className="space-y-2">
          <Label htmlFor="exhibition-start-date">Start date</Label>
          <Input
            id="exhibition-start-date"
            type="date"
            value={settings.startDate}
            onChange={(e) => setSettings({ ...settings, startDate: e.target.value })}
            disabled={!canEdit}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="exhibition-end-date">End date</Label>
          <Input
            id="exhibition-end-date"
            type="date"
            value={settings.endDate}
            onChange={(e) => setSettings({ ...settings, endDate: e.target.value })}
            disabled={!canEdit}
          />
        </div>
        </div>

        <div id="field-refund" className="space-y-2">
          <Label htmlFor="exhibition-refund-policy">Refund policy</Label>
          <Textarea
            id="exhibition-refund-policy"
            rows={2}
            value={settings.refundPolicy}
            onChange={(e) => setSettings({ ...settings, refundPolicy: e.target.value })}
            disabled={!canEdit}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="exhibition-terms">Terms</Label>
          <Textarea
            id="exhibition-terms"
            rows={2}
            value={settings.terms}
            onChange={(e) => setSettings({ ...settings, terms: e.target.value })}
            disabled={!canEdit}
          />
        </div>
      </div>

      {canEdit && (
        <div className="flex flex-wrap items-center justify-end gap-3">
          {isDirty && !updateExhibition.isPending && <span className="text-sm text-muted-foreground" aria-live="polite">You have unsaved changes</span>}
          {isDirty && (
            <Button type="button" variant="ghost" onClick={() => { setSettings(savedRef.current); setVenueId(savedVenueId); }} disabled={updateExhibition.isPending}>
              Discard
            </Button>
          )}
          <Button onClick={handleSaveSettings} disabled={updateExhibition.isPending || !isDirty}>
            {updateExhibition.isPending ? "Saving..." : "Save changes"}
          </Button>
        </div>
      )}
    </div>

    {canManageAddOns && (
      <div id="field-booking-add-ons" className="bg-card border border-border rounded-xl p-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h3 className="font-semibold flex items-center gap-2">
            <PackagePlus className="w-5 h-5 text-primary" aria-hidden="true" />
            Booking add-ons
          </h3>
          <p className="text-sm text-muted-foreground">
            Extras every exhibitor can add when booking a stall here, such as power points, furniture or extra badges.
          </p>
        </div>
        <Button variant="outline" onClick={() => setAddOnsOpen(true)}>Manage add-ons</Button>
        <ExhibitionAddOnsDialog
          open={addOnsOpen}
          onOpenChange={setAddOnsOpen}
          exhibitionId={exhibition.id}
          exhibitionName={exhibition.name}
        />
      </div>
    )}

    {canManagePromoCodes && exhibition.eventId && (
      <EventPromoCodes eventId={exhibition.eventId} canEdit={canManagePromoCodes} defaultAppliesTo="STALLS" />
    )}
    </div>
  );
}
