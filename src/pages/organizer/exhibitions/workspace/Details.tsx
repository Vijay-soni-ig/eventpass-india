import { useEffect, useState } from "react";
import { CityPicker } from "@/components/ui/city-picker";
import { useOutletContext } from "react-router-dom";
import { Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { VenuePicker } from "@/components/venue/VenuePicker";
import { useEvent } from "@/hooks/useEvents";
import { useUpdateExhibition, useUploadCover } from "@/hooks/exhibitor/useExhibitions";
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
  const uploadCover = useUploadCover(exhibition.id);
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

  const handleCoverUpload = (file: File) => {
    uploadCover.mutate(file, {
      onSuccess: () => toast.success("Cover image uploaded"),
      onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to upload cover image"),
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
          <Label>Category</Label>
          <Input
            value={settings.category}
            onChange={(e) => setSettings({ ...settings, category: e.target.value })}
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

        {canEdit && (
          <div className="space-y-2 md:col-span-2">
            <Label>Cover image</Label>
            <p className="text-xs text-muted-foreground">
              Shown on the event card and detail page — visitors see this before anything else.
            </p>
            <div className="flex items-center gap-3">
              <Button variant="outline" asChild disabled={uploadCover.isPending} type="button">
                <label className="cursor-pointer">
                  <Upload className="w-4 h-4 mr-2" />
                  {uploadCover.isPending ? "Uploading..." : "Upload Cover Image"}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleCoverUpload(file);
                      e.target.value = "";
                    }}
                  />
                </label>
              </Button>
              {exhibition.coverImageUrl && <span className="text-sm text-success-ink">Cover image uploaded</span>}
            </div>
            {exhibition.coverImageUrl && (
              <img
                src={exhibition.coverImageUrl}
                alt="Current cover"
                className="mt-2 h-32 rounded-lg object-cover border border-border"
              />
            )}
          </div>
        )}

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
