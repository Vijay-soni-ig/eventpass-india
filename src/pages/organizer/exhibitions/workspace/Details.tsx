import EventCategorySelector from "@/components/events/EventCategorySelector";
import { useEffect, useState } from "react";
import { CityPicker } from "@/components/ui/city-picker";
import { useOutletContext } from "react-router-dom";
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
  // The saved-venue link lives on the linked Event.
  const { data: linkedEvent } = useEvent(exhibition.eventId ?? undefined);
  const savedVenueId = linkedEvent?.venueId ?? null;
  const [venueId, setVenueId] = useState<string | null>(null);
  useEffect(() => { setVenueId(savedVenueId); }, [savedVenueId]);

  const [settings, setSettings] = useState({
    name: "",
    category: "",
    description: "",
    venue: "",
    city: "",
    startDate: "",
    endDate: "",
    status: "draft" as ExhibitionStatus,
    refundPolicy: "",
    terms: "",
  });

  useEffect(() => {
    setSettings({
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
      { id: exhibition.id, ...rest, ...(venueId !== savedVenueId ? { venueId } : {}), ...(status === "cancelled" ? {} : { status }) },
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
    <div className="bg-card border border-border rounded-xl p-6 space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="space-y-2 md:col-span-2">
          <Label>Exhibition name</Label>
          <Input
            value={settings.name}
            onChange={(e) => setSettings({ ...settings, name: e.target.value })}
            disabled={!canEdit}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="exhibition-category">Category</Label>
          <EventCategorySelector
            id="exhibition-category"
            valueBy="name"
            value={settings.category}
            onChange={(category) => setSettings({ ...settings, category })}
            disabled={!canEdit}
          />
        </div>
        <div className="space-y-2">
          <Label>Status</Label>
          <Select
            value={settings.status}
            onValueChange={(v) => setSettings({ ...settings, status: v as ExhibitionStatus })}
            disabled={!canEdit || settings.status === "cancelled"}
          >
            <SelectTrigger aria-label="Status">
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
        </div>
        <div className="space-y-2 md:col-span-2">
          <Label>Description</Label>
          <Textarea
            rows={3}
            value={settings.description}
            onChange={(e) => setSettings({ ...settings, description: e.target.value })}
            disabled={!canEdit}
          />
        </div>

        {(canEdit || cover) && <div className="md:col-span-2">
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

        <CityPicker idPrefix="details" disabled={!canEdit} value={settings.city} onChange={(city) => setSettings({ ...settings, city })} />
        <VenuePicker
          idPrefix="details"
          disabled={!canEdit}
          venueId={venueId}
          venue={settings.venue}
          onChange={(c) => { setVenueId(c.venueId); setSettings((cur) => ({ ...cur, venue: c.venue, city: c.city ?? cur.city })); }}
        />
        <div className="space-y-2">
          <Label>Start date</Label>
          <Input
            type="date"
            value={settings.startDate}
            onChange={(e) => setSettings({ ...settings, startDate: e.target.value })}
            disabled={!canEdit}
          />
        </div>
        <div className="space-y-2">
          <Label>End date</Label>
          <Input
            type="date"
            value={settings.endDate}
            onChange={(e) => setSettings({ ...settings, endDate: e.target.value })}
            disabled={!canEdit}
          />
        </div>

        <div className="space-y-2">
          <Label>Refund policy</Label>
          <Textarea
            rows={2}
            value={settings.refundPolicy}
            onChange={(e) => setSettings({ ...settings, refundPolicy: e.target.value })}
            disabled={!canEdit}
          />
        </div>
        <div className="space-y-2">
          <Label>Terms</Label>
          <Textarea
            rows={2}
            value={settings.terms}
            onChange={(e) => setSettings({ ...settings, terms: e.target.value })}
            disabled={!canEdit}
          />
        </div>
      </div>

      {canEdit && (
        <div className="flex justify-end">
          <Button onClick={handleSaveSettings} disabled={updateExhibition.isPending}>
            {updateExhibition.isPending ? "Saving..." : "Save Changes"}
          </Button>
        </div>
      )}
    </div>
  );
}
