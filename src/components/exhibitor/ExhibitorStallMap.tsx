import { HallPlans } from "@/components/floorplan/HallPlans";
import PublishedFloorPlan from "@/components/PublishedFloorPlan";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/error-state";
import { usePublicFloorPlans } from "@/hooks/usePublicExhibitions";
import { loadProblem } from "@/lib/apiClient";

/**
 * The organizer's published floor plan on the exhibitor's event page, so an exhibitor sees where the free stalls are
 * before applying. Loaded only when the Stalls tab is opened. With no plan it renders nothing: the stall list above stays.
 */
export default function ExhibitorStallMap({ exhibitionId, onApply, canApply, applyPending }: {
  exhibitionId: string;
  onApply?: () => void;
  canApply: boolean;
  applyPending: boolean;
}) {
  const plans = usePublicFloorPlans(exhibitionId);
  if (plans.isLoading) return <Skeleton className="h-72 w-full rounded-2xl" />;
  if (plans.isError) return <ErrorState title="Couldn't load the floor plan" description={loadProblem(plans.error)} onRetry={() => void plans.refetch()} />;
  const floorPlans = plans.data ?? [];
  if (floorPlans.length === 0) return <p className="text-sm text-muted-foreground">The organizer has not published a floor plan yet.</p>;
  return (
    <HallPlans floorPlans={floorPlans}>
      {(plan) => <PublishedFloorPlan floorPlan={plan} hideTitle canApply={canApply} onApply={onApply} applyPending={applyPending} />}
    </HallPlans>
  );
}
