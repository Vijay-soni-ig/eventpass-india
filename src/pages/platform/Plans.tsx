import { useState } from "react";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { PlatformBreadcrumb } from "@/components/platform/PlatformBreadcrumb";
import { toast } from "sonner";
import { formatCurrency } from "@/lib/utils";
import { ApiError } from "@/lib/apiClient";
import { usePlanCatalogue, useUpdateCataloguePlan, type CataloguePlan } from "@/hooks/platform/usePlatformAdmin";

const LIMITS = [
  { key: "eventLimit", label: "Events" },
  { key: "visitorLimit", label: "Visitors" },
  { key: "attendeePerEventLimit", label: "Attendees per event" },
  { key: "exhibitorLimit", label: "Exhibitors" },
  { key: "stallLimit", label: "Stalls" },
  { key: "teamMemberLimit", label: "Team members" },
] as const;

type LimitKey = (typeof LIMITS)[number]["key"];

const limitText = (n: number | null) => (n === null ? "Unlimited" : n.toLocaleString("en-IN"));

function EditPlan({ plan, onClose }: { plan: CataloguePlan; onClose: () => void }) {
  const update = useUpdateCataloguePlan();
  const [name, setName] = useState(plan.name);
  const [description, setDescription] = useState(plan.description ?? "");
  const [price, setPrice] = useState(String(plan.price));
  const [active, setActive] = useState(plan.active);
  // An empty box means unlimited.
  const [limits, setLimits] = useState<Record<LimitKey, string>>(
    Object.fromEntries(LIMITS.map((l) => [l.key, plan[l.key] === null ? "" : String(plan[l.key])])) as Record<LimitKey, string>,
  );

  const error = (() => {
    if (!name.trim()) return "Enter a plan name.";
    if (price.trim() === "" || !(Number(price) >= 0)) return "Enter a price of 0 or more.";
    for (const l of LIMITS) {
      const v = limits[l.key].trim();
      if (v !== "" && !(Number.isInteger(Number(v)) && Number(v) >= 0)) return `${l.label} limit must be a whole number, or empty for unlimited.`;
    }
    return null;
  })();

  const save = () => {
    update.mutate(
      {
        id: plan.id,
        name: name.trim(),
        description: description.trim() || null,
        price: Number(price),
        active,
        ...Object.fromEntries(LIMITS.map((l) => [l.key, limits[l.key].trim() === "" ? null : Number(limits[l.key])])),
      },
      {
        onSuccess: () => {
          toast.success(`${name.trim()} updated.`);
          onClose();
        },
        onError: (err) => toast.error(err instanceof ApiError ? err.message : "Couldn't save the plan."),
      },
    );
  };

  return (
    <div className="space-y-4 mt-4">
      <div>
        <Label htmlFor="plan-name" className="text-xs">Plan name</Label>
        <Input id="plan-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
      </div>
      <div>
        <Label htmlFor="plan-description" className="text-xs">Description <span className="text-muted-foreground">(optional)</span></Label>
        <Input id="plan-description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} />
      </div>
      <div>
        <Label htmlFor="plan-price" className="text-xs">Price (₹)</Label>
        <Input id="plan-price" type="number" min={0} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} />
        <p className="mt-1 text-xs text-muted-foreground">Applies to new purchases only. Past purchases keep the price they were sold at.</p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {LIMITS.map((l) => (
          <div key={l.key}>
            <Label htmlFor={`limit-${l.key}`} className="text-xs">{l.label}</Label>
            <Input
              id={`limit-${l.key}`}
              type="number"
              min={0}
              step={1}
              placeholder="Unlimited"
              value={limits[l.key]}
              onChange={(e) => setLimits((prev) => ({ ...prev, [l.key]: e.target.value }))}
            />
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">Leave a limit empty for unlimited. Lowering a limit never removes what an organizer already has; it only stops them adding more.</p>
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm font-medium">Available to buy</p>
          <p className="text-xs text-muted-foreground">Turn off to stop selling this plan. Current subscribers keep it.</p>
        </div>
        <Switch checked={active} onCheckedChange={setActive} aria-label="Plan available to buy" />
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={save} disabled={!!error || update.isPending}>{update.isPending ? "Saving..." : "Save plan"}</Button>
      </div>
    </div>
  );
}

export default function PlatformPlans() {
  const { data: plans, isLoading, isError, refetch } = usePlanCatalogue();
  const [editing, setEditing] = useState<CataloguePlan | null>(null);

  if (isLoading) return <LoadingState label="Loading plans..." />;
  if (isError || !plans) return <ErrorState description="Couldn't load plans." onRetry={() => refetch()} />;

  return (
    <div className="space-y-6">
      <PlatformBreadcrumb page="Plans" />
      <PageHeader title="Plans" description="Set the price and limits of each subscription plan." />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {plans.map((p) => (
          <div key={p.id} className="bg-card border border-border rounded-xl p-5 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold">{p.name}</h2>
                <p className="text-xs text-muted-foreground">{p.subscriberCount} current subscriber{p.subscriberCount === 1 ? "" : "s"}</p>
              </div>
              <StatusBadge status={p.active ? "active" : "inactive"} />
            </div>
            <p className="text-2xl font-bold">{formatCurrency(p.price)}</p>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
              {LIMITS.map((l) => (
                <div key={l.key} className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">{l.label}</dt>
                  <dd className="font-medium">{limitText(p[l.key])}</dd>
                </div>
              ))}
            </dl>
            <Button variant="outline" size="sm" onClick={() => setEditing(p)}>Edit plan</Button>
          </div>
        ))}
      </div>

      <Sheet open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <SheetContent className="overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Edit {editing?.name}</SheetTitle>
            <SheetDescription>Changes are saved to the live plan and recorded in the audit log.</SheetDescription>
          </SheetHeader>
          {editing && <EditPlan key={editing.id} plan={editing} onClose={() => setEditing(null)} />}
        </SheetContent>
      </Sheet>
    </div>
  );
}
