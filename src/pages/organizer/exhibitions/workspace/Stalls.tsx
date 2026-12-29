import { useState } from "react";
import { useOutletContext } from "react-router-dom";
import { PackagePlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ExhibitionAddOnsDialog } from "@/components/organizer/stalls/ExhibitionAddOnsDialog";
import { StallOpeningCard } from "@/components/organizer/stalls/StallOpeningCard";
import { StallPaymentPlanCard } from "@/components/organizer/stalls/StallPaymentPlanCard";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import { useFieldFromHash } from "@/hooks/useFieldFromHash";
import OrganizerStalls from "@/pages/organizer/stalls/Stalls";
import type { EventWorkspaceContext } from "@/components/organizer/exhibitions/EventWorkspaceLayout";

export default function Stalls() {
  const { exhibition, canManageStalls } = useOutletContext<EventWorkspaceContext>();
  const { user } = useAuth();
  const [addOnsOpen, setAddOnsOpen] = useState(false);
  useFieldFromHash(true);

  return (
    <div className="space-y-6">
      {/* UI gating only; the add-on API checks stall:manage itself. */}
      {canManageStalls && (
        <div id="field-booking-add-ons" className="bg-card border border-border rounded-xl p-4 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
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
          <ExhibitionAddOnsDialog open={addOnsOpen} onOpenChange={setAddOnsOpen} exhibitionId={exhibition.id} exhibitionName={exhibition.name} />
        </div>
      )}
      {canManageStalls && exhibition.eventId && hasOrganizerPermission(user?.roles, "event:update") && <StallOpeningCard eventId={exhibition.eventId} />}
      {canManageStalls && <StallPaymentPlanCard exhibitionId={exhibition.id} canMoveDates={hasOrganizerPermission(user?.roles, "payment:manage")} />}
      <OrganizerStalls exhibitionId={exhibition.id} />
    </div>
  );
}
