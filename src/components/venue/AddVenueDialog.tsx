import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAuth } from "@/hooks/useAuth";
import { memberCan } from "@/lib/permissions";
import { api } from "@/lib/apiClient";
import { VenueForm, emptyVenueForm, validateVenueForm, venuePayload, type VenueFormValues } from "./VenueForm";
import type { SavedVenue } from "./VenuePicker";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called with the venue that was just saved, so the form that opened this dialog can select it. */
  onCreated: (venue: SavedVenue) => void;
}

/** Add a venue without leaving the event or exhibition form the organizer is filling in. */
export function AddVenueDialog({ open, onOpenChange, onCreated }: Props) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const organizers = useMemo(() => (user?.roles.organizer ?? []).filter((m) => memberCan(m, "venue:manage")), [user]);
  const [form, setForm] = useState<VenueFormValues>(() => emptyVenueForm(organizers.length === 1 ? organizers[0].organizerId : ""));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const found = validateVenueForm(form);
    if (organizers.length > 1 && !form.organizerId) found.organizerId = "Choose an organization";
    setErrors(found);
    if (Object.keys(found).length > 0) { toast.error(Object.values(found)[0]); return; }
    setBusy(true);
    try {
      const { venue } = await api.post<{ venue: SavedVenue }>("/api/venues", venuePayload(form, false, organizers.length > 1));
      await queryClient.invalidateQueries({ queryKey: ["wizard-venues"] });
      toast.success("Venue saved");
      setForm(emptyVenueForm(organizers.length === 1 ? organizers[0].organizerId : ""));
      onOpenChange(false);
      onCreated(venue);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to create venue");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add a venue</DialogTitle>
          <DialogDescription>It is saved to your Venues and selected for this form.</DialogDescription>
        </DialogHeader>
        <VenueForm idPrefix="quick-venue" mode="create" value={form} onChange={setForm} errors={errors} busy={busy} organizers={organizers} onSubmit={() => void submit()} onCancel={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}
