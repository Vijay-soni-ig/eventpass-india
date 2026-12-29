import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ErrorState } from "@/components/ui/error-state";
import { LoadingState } from "@/components/ui/loading-state";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BookingBlockedNotice } from "@/components/exhibitor/BookingBlockedNotice";
import { ParticipationStallList } from "@/components/exhibitor/ParticipationStallList";
import { ParticipationStallMap } from "@/components/exhibitor/ParticipationStallMap";
import { StallLineNotice } from "@/components/exhibitor/StallLineNotice";
import { useStallLine } from "@/hooks/exhibitor/useStallLine";
import { useParticipationFloorPlans, type Participation } from "@/hooks/exhibitor/useParticipations";
import type { BookingBlock } from "@/lib/exhibitorKyc";
import { holdsUnpaidStall } from "@/lib/exhibitorBookings";
import { readOnlyReason } from "@/lib/stallMapAccess";

/** Choosing a stall from My bookings, on the map or in a list, or changing the one they hold. */
export function StallPickerDialog({ participation, onClose, onReserved, onContinue, canManage, bookingBlock }: {
  participation: Participation;
  onClose: () => void;
  onReserved: (participationId: string) => void;
  /** Carries on with the stall they already hold. */
  onContinue: (participationId: string) => void;
  canManage: boolean;
  bookingBlock: BookingBlock | null;
}) {
  const queryClient = useQueryClient();
  // Gets the keyboard back when the dialog closes.
  const [opener] = useState(() => document.activeElement);
  const { data: floorPlans, isLoading, isError, refetch } = useParticipationFloorPlans(participation.id);
  const [view, setView] = useState<"map" | "list">("map");
  const hasMap = !!floorPlans && floorPlans.length > 0;
  const stallLine = useStallLine(participation, canManage && !bookingBlock);
  const held = holdsUnpaidStall(participation) ? participation.stalls?.[0] : undefined;

  // Start from what is free now, not from what an earlier visit saw.
  useEffect(() => {
    void queryClient.invalidateQueries({ queryKey: ["participations", participation.id] });
  }, [queryClient, participation.id]);

  const then = (next: (participationId: string) => void) => (participationId: string) => {
    onClose();
    next(participationId);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-w-3xl max-h-[85vh] overflow-y-auto xl:max-w-6xl"
        // Esc first ends a walk through the 3D hall; the next one closes the dialog.
        onEscapeKeyDown={(event) => {
          if (document.querySelector('[data-walking="true"]')) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
        }}
      >
        <DialogHeader>
          <DialogTitle>{bookingBlock ? "Stall availability" : held ? "Change your stall" : "Choose a stall"}</DialogTitle>
          {!bookingBlock && (
            <DialogDescription>
              {held
                ? `You hold stall ${held.code ?? held.id.slice(0, 6)}. It stays yours until you switch to another one.`
                : "Pick a stall to see its details. Reserving holds it for you for 1 hour while you review and pay."}
            </DialogDescription>
          )}
        </DialogHeader>
        <BookingBlockedNotice block={bookingBlock} />
        <StallLineNotice stallLine={stallLine} />
        {hasMap && (
          <div className="flex justify-end">
            <Tabs value={view} onValueChange={(v) => setView(v as "map" | "list")}>
              <TabsList>
                <TabsTrigger value="map" aria-controls="stall-choices">Map</TabsTrigger>
                <TabsTrigger value="list" aria-controls="stall-choices">List</TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
        )}
        <div id="stall-choices" className="grid min-w-0 gap-4" {...(hasMap ? { role: "tabpanel", "aria-label": view === "map" ? "Stalls on the map" : "Stalls in a list" } : {})}>
          {isLoading ? (
            <LoadingState label="Loading stalls..." />
          ) : isError && !hasMap && view === "map" ? (
            <div className="space-y-3">
              <ErrorState
                title="Couldn't load the floor plan"
                description="You can retry the floor plan or switch to the stall list while the map is unavailable."
                onRetry={() => void refetch()}
              />
              <div className="flex justify-end">
                <Button variant="outline" onClick={() => setView("list")}>Use stall list</Button>
              </div>
            </div>
          ) : hasMap && view === "map" ? (
            <ParticipationStallMap participation={participation} canManage={canManage} bookingBlock={bookingBlock} inDialog onReserved={then(onReserved)} onContinue={then(onContinue)} />
          ) : (
            <ParticipationStallList participation={participation} blockedReason={readOnlyReason(participation, canManage, bookingBlock) ?? stallLine.reason} onReserved={then(onReserved)} />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
