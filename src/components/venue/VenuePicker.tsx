import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { MapPin, Plus } from "lucide-react";
import { AddVenueDialog } from "./AddVenueDialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { api } from "@/lib/apiClient";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";

export interface SavedVenue { id: string; name: string; address: string | null; city: string | null; state: string | null; postalCode: string | null }

/** The venue fields an event or exhibition form copies from a saved venue. */
export interface VenueChoice { venueId: string | null; venue: string; city?: string }

const MAX_VENUE_TEXT = 200;
export const venueDisplayText = (v: Pick<SavedVenue, "name" | "address">) => [v.name, v.address].filter(Boolean).join(", ").slice(0, MAX_VENUE_TEXT);

/** The organizer's active saved venues (Venues screen). A member without venue access gets an empty list and a plain text box. */
export function useSavedVenues() {
  return useQuery({
    queryKey: ["wizard-venues"],
    queryFn: () => api.get<{ venues: SavedVenue[] }>("/api/venues?status=active&pageSize=100").then((r) => r.venues),
    retry: false,
  });
}

interface Props {
  idPrefix: string;
  venueId: string | null;
  venue: string;
  onChange: (choice: VenueChoice) => void;
  required?: boolean;
  disabled?: boolean;
  error?: string;
  className?: string;
}

/**
 * Venue field for event and exhibition forms: a searchable dropdown of saved venues, with "Enter a venue by hand" for a place
 * that is not saved yet, and a link to add a new venue. Picking a saved venue fills the venue text and city and links the event
 * to it (map pin, halls, directions); typing by hand clears that link.
 */
export function VenuePicker({ idPrefix, venueId, venue, onChange, required, disabled, error, className }: Props) {
  const { user } = useAuth();
  const canManage = hasOrganizerPermission(user?.roles, "venue:manage");
  const { data: venues = [], isLoading } = useSavedVenues();
  const [adding, setAdding] = useState(false);

  const options = useMemo(() => {
    const list = venues.map((v) => ({
      value: v.id,
      label: v.name,
      hint: [v.city, v.state].filter(Boolean).join(", ") || undefined,
      keywords: [v.address ?? "", v.city ?? "", v.state ?? "", v.postalCode ?? ""].filter(Boolean),
    }));
    // A venue that was archived after it was linked still shows by name instead of an empty box.
    if (venueId && !venues.some((v) => v.id === venueId)) list.unshift({ value: venueId, label: venue || "Linked venue", hint: "archived", keywords: [] });
    return list;
  }, [venues, venueId, venue]);

  const picked = venueId ? venues.find((v) => v.id === venueId) : undefined;
  const hasSaved = venues.length > 0 || Boolean(venueId);

  const choose = (value: string) => {
    if (!value) return onChange({ venueId: null, venue: "" });
    const v = venues.find((x) => x.id === value);
    if (v) onChange({ venueId: v.id, venue: venueDisplayText(v), city: v.city ?? undefined });
  };

  return (
    <div className={className}>
      <div className="space-y-2">
        <Label htmlFor={picked || hasSaved ? `${idPrefix}-saved-venue` : `${idPrefix}-venue`}>Venue{required ? " *" : ""}</Label>
        {hasSaved && (
          <SearchableSelect
            id={`${idPrefix}-saved-venue`}
            value={venueId ?? ""}
            onValueChange={choose}
            options={options}
            loading={isLoading}
            disabled={disabled}
            allLabel="Enter a venue by hand"
            placeholder="Choose a saved venue"
            searchPlaceholder="Search venues by name, city or address"
            emptyText="No saved venue matches."
            aria-invalid={!!error}
          />
        )}
        {picked ? (
          <p className="flex items-start gap-1 text-xs text-muted-foreground">
            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{[picked.address, picked.city, picked.state, picked.postalCode].filter(Boolean).join(", ")}</span>
          </p>
        ) : (
          <div className="relative">
            <MapPin className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <Input
              id={`${idPrefix}-venue`}
              className="pl-9"
              placeholder="Venue name and address"
              maxLength={MAX_VENUE_TEXT}
              disabled={disabled}
              value={venue}
              aria-invalid={!!error}
              onChange={(e) => onChange({ venueId: null, venue: e.target.value })}
            />
          </div>
        )}
        {error && <p className="text-xs text-destructive">{error}</p>}
        <p className="text-xs text-muted-foreground">
          {hasSaved ? "Saved venues keep their map pin, halls and directions on the public page. " : "Save your venue once and pick it here next time. "}
          {canManage && (
            <button type="button" disabled={disabled} onClick={() => setAdding(true)} className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
              <Plus className="h-3 w-3" aria-hidden="true" />Add a new venue
            </button>
          )}
        </p>
      </div>
      {canManage && (
        <AddVenueDialog open={adding} onOpenChange={setAdding} onCreated={(v) => onChange({ venueId: v.id, venue: venueDisplayText(v), city: v.city ?? undefined })} />
      )}
    </div>
  );
}
