import { Link } from "react-router-dom";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/hooks/useAuth";
import { useExhibition, useExhibitionStalls } from "@/hooks/exhibitor/useExhibitions";
import { useFloorPlans } from "@/hooks/organizer/useFloorPlanLayout";
import { useOrganizerExhibitorsOverview } from "@/hooks/organizer/useOrganizerExhibitorsOverview";
import { exhibitorNextStep } from "@/lib/exhibitorList";
import { exhibitionNextSteps } from "@/lib/exhibitionNextSteps";
import { hasOrganizerPermission } from "@/lib/permissions";

/** What is waiting for the organizer on an exhibition, each line leading to the screen that does it. */
export default function ExhibitionNextSteps({ exhibitionId, draft }: { exhibitionId: string; draft: boolean }) {
  const { user } = useAuth();
  const can = (permission: Parameters<typeof hasOrganizerPermission>[1]) => hasOrganizerPermission(user?.roles, permission);
  const canExhibitors = can("exhibitionExhibitor:view");
  const canStalls = can("stall:manage");
  const canTickets = can("ticketType:manage");

  const exhibition = useExhibition(exhibitionId);
  const exhibitors = useOrganizerExhibitorsOverview();
  const stalls = useExhibitionStalls(canStalls ? exhibitionId : undefined);
  const floorPlans = useFloorPlans(canStalls ? exhibitionId : undefined);

  const loading = exhibition.isLoading || exhibitors.isLoading || stalls.isLoading || floorPlans.isLoading;
  if (loading) return null;

  const waiting = exhibitors.rows
    .filter((row) => row.kind === "exhibition" && row.parentId === exhibitionId)
    .map((row) => exhibitorNextStep(row));
  const count = (step: ReturnType<typeof exhibitorNextStep>) => waiting.filter((item) => item === step).length;
  const steps = exhibitionNextSteps(exhibitionId, {
    toReview: canExhibitors ? count("review") : 0,
    toAssign: canExhibitors && canStalls ? count("assign_stall") : 0,
    toPay: canExhibitors ? count("awaiting_payment") : 0,
    // Unknown (not permitted, or the request failed) is left out rather than reported as missing.
    ticketTypes: canTickets ? exhibition.data?.ticketTypes?.length : undefined,
    stalls: stalls.data?.length,
    // A draft's publish checklist already lists the floor plan.
    floorPlans: draft ? undefined : floorPlans.data?.length,
  });
  const failed = exhibition.isError || exhibitors.isError || stalls.isError || floorPlans.isError;

  return (
    <Card>
      <CardHeader><CardTitle>Needs your attention</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {failed && <p role="alert" className="text-sm text-destructive">Some of this couldn't be loaded. Reload the page to try again.</p>}
        {steps.length === 0 && !failed && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground"><CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" />Nothing is waiting for you.</p>
        )}
        {steps.length > 0 && (
          <ul className="divide-y divide-border">
            {steps.map((step) => (
              <li key={step.key}>
                <Link to={step.to} className="flex min-h-11 items-center justify-between gap-3 py-2 text-sm hover:text-primary">
                  <span>{step.label}</span>
                  <span className="inline-flex shrink-0 items-center gap-1 font-medium text-primary">{step.action}<ArrowRight className="h-4 w-4" aria-hidden="true" /></span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
