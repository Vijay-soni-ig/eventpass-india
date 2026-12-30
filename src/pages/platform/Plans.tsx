import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { AddOnTable } from "@/components/platform/plans/AddOnTable";
import { LaunchOffers } from "@/components/platform/plans/LaunchOffers";
import { limitText } from "@/components/platform/plans/planChanges";
import { PlanEditor } from "@/components/platform/plans/PlanEditor";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { ErrorState } from "@/components/ui/error-state";
import { LoadingState } from "@/components/ui/loading-state";
import { PageHeader } from "@/components/ui/page-header";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCanManage } from "@/hooks/platform/useCanManage";
import { usePlanCatalogue, useUpdateCataloguePlan, type CataloguePlan } from "@/hooks/platform/usePlatformAdmin";
import { ApiError } from "@/lib/apiClient";
import { isPlanCode, PLAN_ORDER, planCadence, planPrice } from "@/lib/planCatalogue";

const organizers = (n: number) => `${n.toLocaleString("en-IN")} ${n === 1 ? "organizer" : "organizers"}`;
const COLUMNS = "md:grid-cols-[1.5fr_1.4fr_repeat(4,1fr)_7rem]";

function PlanRow({ plan, canManage, onOpen }: { plan: CataloguePlan; canManage: boolean; onOpen: () => void }) {
  const update = useUpdateCataloguePlan();
  const confirm = useConfirm();
  const sold = isPlanCode(plan.code);

  const setOnWebsite = async (active: boolean) => {
    if (!active && !(await confirm({
      title: `Take ${plan.name} off the website?`,
      description: `Nobody can buy it until you switch it on again.${plan.subscriberCount > 0 ? ` ${organizers(plan.subscriberCount)} on it ${plan.subscriberCount === 1 ? "keeps" : "keep"} it.` : ""}`,
      confirmLabel: "Take it off",
    }))) return;
    update.mutate({ id: plan.id, active }, {
      onSuccess: () => toast.success(active ? `${plan.name} is on the website.` : `${plan.name} is off the website.`),
      onError: (err) => toast.error(err instanceof ApiError ? err.message : "Couldn't change the plan."),
    });
  };

  const name = <span className="flex flex-wrap items-center gap-2 font-semibold">{plan.name}{plan.recommended && <Badge variant="secondary">Recommended</Badge>}</span>;
  const cell = "hidden md:block";
  return (
    <li className={`relative grid grid-cols-[1fr_auto] items-center gap-x-4 px-4 py-3 text-sm hover:bg-muted/40 ${COLUMNS}`}>
      {/* The whole row opens the plan; the switch sits above that. */}
      {canManage ? <button type="button" onClick={onOpen} aria-label={`Change ${plan.name}`} className="text-left after:absolute after:inset-0 after:content-['']">{name}</button> : name}
      <span className="col-start-1 md:col-start-auto"><span className="font-medium">{planPrice(plan)}</span> <span className="text-muted-foreground">{planCadence(plan)}</span></span>
      <span className={cell}>{limitText(plan.attendeePerEventLimit)}</span>
      <span className={cell}>{plan.stallLimit === 0 ? "None" : limitText(plan.stallLimit)}</span>
      <span className={cell}>{limitText(plan.teamMemberLimit)}</span>
      <span className="col-start-1 text-muted-foreground md:col-start-auto md:text-foreground">{plan.subscriberCount.toLocaleString("en-IN")}<span className="md:hidden"> {plan.subscriberCount === 1 ? "organizer" : "organizers"}</span></span>
      <span className="relative z-10 col-start-2 row-span-3 row-start-1 flex items-center justify-end gap-3 md:col-start-auto md:row-span-1 md:row-start-auto md:justify-between">
        {!sold ? <span className="text-muted-foreground">Not sold</span> : plan.alwaysOn ? <span className="text-muted-foreground">Always on</span> : (
          <Switch checked={plan.active} onCheckedChange={setOnWebsite} disabled={!canManage || update.isPending} aria-label={`${plan.name} on website`} />
        )}
        <ChevronRight className="hidden h-4 w-4 text-muted-foreground md:block" aria-hidden="true" />
      </span>
    </li>
  );
}

export default function PlatformPlans() {
  const { data: plans, isLoading, isError, refetch } = usePlanCatalogue();
  const canManage = useCanManage("pricing");
  const [editing, setEditing] = useState<CataloguePlan | null>(null);
  const [showUnused, setShowUnused] = useState(false);

  if (isLoading) return <LoadingState label="Loading plans..." />;
  if (isError || !plans) return <ErrorState description="Couldn't load plans." onRetry={() => refetch()} />;

  const listed = PLAN_ORDER.flatMap((code) => plans.find((p) => p.code === code) ?? []);
  // Old plans that were never on the price list stay out of the way.
  const unused = plans.filter((p) => !isPlanCode(p.code));
  const recommendedNow = editing ? plans.find((p) => p.recommended && p.id !== editing.id && p.exhibitions === editing.exhibitions)?.name ?? null : null;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Plans"
        description={`What organizers pay and what they get.${canManage ? " Click a plan to change it." : ""}`}
        actions={<Button asChild variant="outline"><Link to="/pricing" target="_blank" rel="noreferrer">See the website page</Link></Button>}
      />
      <Tabs defaultValue="plans">
        <TabsList aria-label="What to look at">
          <TabsTrigger value="plans">Plans</TabsTrigger>
          <TabsTrigger value="add-ons">Add-ons</TabsTrigger>
          <TabsTrigger value="offers">Launch offers</TabsTrigger>
        </TabsList>

        <TabsContent value="plans" className="mt-4 space-y-3">
          <div className="overflow-hidden rounded-xl border border-border bg-card">
            <div aria-hidden="true" className={`hidden gap-x-4 border-b border-border bg-muted/60 px-4 py-2 text-xs font-medium text-muted-foreground md:grid ${COLUMNS}`}>
              <span>Plan</span><span>Price</span><span>Attendees</span><span>Stalls</span><span>Team seats</span><span>Organizers</span><span>On website</span>
            </div>
            <ul className="divide-y divide-border">
              {[...listed, ...(showUnused ? unused : [])].map((p) => <PlanRow key={p.id} plan={p} canManage={canManage} onOpen={() => setEditing(p)} />)}
            </ul>
          </div>
          <p className="text-sm text-muted-foreground">New organizers start on {plans.filter((p) => p.alwaysOn).map((p) => p.name).join(" or ")}, so {plans.filter((p) => p.alwaysOn).length === 1 ? "it stays" : "they stay"} on.</p>
          {unused.length > 0 && (
            <p className="text-sm text-muted-foreground">
              {unused.length === 1 ? "1 plan" : `${unused.length} plans`} not in use: {unused.map((p) => p.name).join(", ")}.{" "}
              <button type="button" onClick={() => setShowUnused(!showUnused)} aria-expanded={showUnused} className="font-medium text-primary underline-offset-2 hover:underline">{showUnused ? "Hide" : "Show"}</button>
            </p>
          )}
        </TabsContent>
        <TabsContent value="add-ons" className="mt-4"><AddOnTable plans={plans} canManage={canManage} /></TabsContent>
        <TabsContent value="offers" className="mt-4"><LaunchOffers plans={plans} canManage={canManage} /></TabsContent>
      </Tabs>

      <Sheet open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
          <SheetHeader>
            <SheetTitle>Change {editing?.name}</SheetTitle>
            <SheetDescription>{editing && `${organizers(editing.subscriberCount)} on this plan now.`}</SheetDescription>
          </SheetHeader>
          {editing && <PlanEditor key={editing.id} plan={editing} recommendedNow={recommendedNow} onClose={() => setEditing(null)} />}
        </SheetContent>
      </Sheet>
    </div>
  );
}
