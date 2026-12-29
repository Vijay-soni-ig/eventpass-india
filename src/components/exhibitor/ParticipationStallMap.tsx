import { useEffect, useState } from "react";
import { Store } from "lucide-react";
import { toast } from "sonner";
import { useJoinWaitlist, useLeaveWaitlist, useParticipationFloorPlans, useParticipationWaitlist, type Participation } from "@/hooks/exhibitor/useParticipations";
import { useReserveStall } from "@/hooks/exhibitor/useReserveStall";
import type { BookingBlock } from "@/lib/exhibitorKyc";
import { StallLineNotice } from "@/components/exhibitor/StallLineNotice";
import { useStallLine } from "@/hooks/exhibitor/useStallLine";
import { readOnlyReason } from "@/lib/stallMapAccess";
import FloorPlanStallPicker from "@/components/exhibitor/FloorPlanStallPicker";
import { ParticipationStallList } from "@/components/exhibitor/ParticipationStallList";
import { useBusiness } from "@/hooks/exhibitor/useBusiness";
import { BookingBlockedNotice } from "@/components/exhibitor/BookingBlockedNotice";
import type { FocusRequest } from "@/components/floorplan/focusRequest";
import { HallPlans } from "@/components/floorplan/HallPlans";
import { StallFinder } from "@/components/floorplan/StallFinder";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { formatShortDate } from "@/lib/dateFormat";

/**
 * The exhibitor's stall map for one participation, on the Stalls page. Approved
 * exhibitors reserve straight from it, or change the stall they hold until it is paid for; everyone else can browse it
 * with their own stalls outlined.
 * The "Choose a stall" dialog on My bookings shows the same map.
 */
export function ParticipationStallMap({
  participation,
  canManage,
  bookingBlock,
  onReserved,
  onContinue,
  focusStall = null,
  inDialog = false,
}: {
  participation: Participation;
  canManage: boolean;
  bookingBlock: BookingBlock | null;
  onReserved: (participationId: string) => void;
  /** Carries on with the stall they already hold, which is not paid for yet. */
  onContinue: (participationId: string) => void;
  /** Opens this stall whenever `token` changes. */
  focusStall?: FocusRequest | null;
  /** Inside a dialog, which shows the booking notice itself. */
  inDialog?: boolean;
}) {
  const { data: floorPlans, isLoading, isError, refetch } = useParticipationFloorPlans(participation.id, { live: true });
  const { reserve, reserving, labels, current } = useReserveStall(participation, onReserved);
  const waitlistQuery = useParticipationWaitlist(participation.id, participation.status === "approved" && canManage);
  const joinWaitlist = useJoinWaitlist(participation.id);
  const leaveWaitlist = useLeaveWaitlist(participation.id);
  // The latest of what the page asks for and what the finder found.
  const [found, setFound] = useState<FocusRequest | null>(null);
  const focus = found && found.token > (focusStall?.token ?? 0) ? found : focusStall;
  const { data: business } = useBusiness();
  const brand = business ? { name: business.companyName, logoUrl: business.logoUrl, primaryColor: business.brandPrimaryColor, secondaryColor: business.brandSecondaryColor } : null;

  // Start from fresh availability whenever a participation's map is opened.
  useEffect(() => {
    // The dialog has just asked for it itself.
    if (!inDialog) void refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [participation.id]);

  const stallLine = useStallLine(participation, canManage && !bookingBlock);
  const reason = readOnlyReason(participation, canManage, bookingBlock) ?? stallLine.reason;
  const mineStallIds = (participation.stalls ?? []).map((stall) => stall.id);
  const held = participation.heldStalls ?? [];
  const exhibition = participation.exhibition;
  // Only a public event has a page a stall link can open.
  const publicEventId = exhibition?.visibility === "public" && (exhibition.status === "live" || exhibition.status === "completed") ? exhibition.eventId : null;

  const handleSelect = (stallId: string) => {
    if (reason) {
      toast.error(reason);
      return;
    }
    reserve(stallId);
  };

  if (isLoading) return <LoadingState label="Loading the stall map..." />;
  // A map already on the screen stays there when asking again fails.
  if (isError && !floorPlans) {
    return <ErrorState title="Couldn't load the stall map" description="Retry to see current availability." onRetry={() => refetch()} />;
  }
  if (!floorPlans || floorPlans.length === 0) {
    // A map is optional: the stalls can be chosen without one.
    if (!reason) {
      return (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">The organizer has not shared a map of the hall, so the free stalls are in a list.</p>
          <ParticipationStallList participation={participation} blockedReason={null} onReserved={onReserved} />
        </div>
      );
    }
    return (
      <EmptyState
        icon={Store}
        title="No stall map yet"
        description="The organizer hasn't published a floor plan for this exhibition. Check back soon."
      />
    );
  }

  return (
    <div className="space-y-3">
      {!inDialog && <BookingBlockedNotice block={bookingBlock} />}
      {!inDialog && <StallLineNotice stallLine={stallLine} />}
      {held.length > 0 && !reason && (
        <div role="status" className="rounded-lg border border-success/30 bg-success/10 p-3 text-sm">
          The organizer is holding {held.length === 1 ? "a stall" : `${held.length} stalls`} for you:{" "}
          <strong>{held.map((s) => s.code ?? "stall").join(", ")}</strong>
          {held.length === 1 && held[0].heldUntil ? ` (until ${formatShortDate(held[0].heldUntil)})` : ""}. Reserve {held.length === 1 ? "it" : "one"} from the map.
        </div>
      )}
      {mineStallIds.length === 0 && <StallFinder floorPlans={floorPlans} onShow={(stallId, byKeyboard) => setFound({ stallId, token: Date.now(), byKeyboard })} />}
      {/* Opens on the hall with the exhibitor's own stall, or the one held for them. */}
      <HallPlans floorPlans={floorPlans} focusStallId={focus?.stallId ?? mineStallIds[0] ?? held[0]?.id} focusToken={focus?.token}>
        {(plan) => (
          <FloorPlanStallPicker
            floorPlan={plan}
            onSelectStall={handleSelect}
            selecting={reserving}
            reserveLabels={labels}
            onContinue={current ? () => onContinue(participation.id) : undefined}
            readOnly={!!reason}
            readOnlyNote={reason ?? undefined}
            mineStallIds={mineStallIds}
            focusStall={focus}
            inDialog={inDialog}
            brand={brand}
            event={exhibition ? { publicId: publicEventId, name: exhibition.name, startDate: exhibition.startDate, endDate: exhibition.endDate } : null}
            waitlist={
              participation.status === "approved" && canManage
                ? {
                    entries: waitlistQuery.data ?? [],
                    pending: joinWaitlist.isPending || leaveWaitlist.isPending,
                    onJoin: (stallId) =>
                      joinWaitlist.mutate(stallId, {
                        onSuccess: (r) => toast.success(r.position === 1 ? "You're next in line for this stall." : `You're number ${r.position} in line.`),
                        onError: (err) => toast.error(err instanceof Error ? err.message : "Could not join the waitlist"),
                      }),
                    onLeave: (stallId) =>
                      leaveWaitlist.mutate(stallId, {
                        onSuccess: () => toast.success("You left the waitlist."),
                        onError: (err) => toast.error(err instanceof Error ? err.message : "Could not leave the waitlist"),
                      }),
                  }
                : undefined
            }
          />
        )}
      </HallPlans>
    </div>
  );
}
