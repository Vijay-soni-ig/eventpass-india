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
import { useAddOnRates, usePlanCatalogue, useUpdateAddOnRate, useUpdateCataloguePlan, type AddOnRateData, type CataloguePlan } from "@/hooks/platform/usePlatformAdmin";

const LIMITS = [
  { key: "eventLimit", label: "Events" },
  { key: "attendeePerEventLimit", label: "Attendees per event" },
  { key: "visitorLimit", label: "Visitors (all events)" },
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
      {plan.subscriberCount > 0 && (
        <p role="alert" className="text-xs rounded-lg border border-warning/40 bg-warning/10 text-warning-ink p-3">
          {plan.subscriberCount} organizer{plan.subscriberCount === 1 ? " is" : "s are"} on this plan right now. Limit changes apply to them straight away,
          and lowering a limit stops them adding more. A price change affects new purchases only.
        </p>
      )}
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

const KIND_LABEL: Record<AddOnRateData["kind"], string> = {
  ATTENDEES: "Extra attendees (one event)",
  STALLS: "Extra stalls",
  SEAT: "Extra team seat",
  ANNUAL_EVENT: "Extra event on Growth Annual",
};

function EditRate({ rate, planName, onClose }: { rate: AddOnRateData; planName: string; onClose: () => void }) {
  const update = useUpdateAddOnRate();
  const [packSize, setPackSize] = useState(String(rate.packSize));
  const [price, setPrice] = useState(String(rate.price));
  const [maxTotal, setMaxTotal] = useState(rate.maxTotal === null ? "" : String(rate.maxTotal));
  const [maxPacks, setMaxPacks] = useState(rate.maxPacks === null ? "" : String(rate.maxPacks));

  const whole = (v: string, min: number) => Number.isInteger(Number(v)) && Number(v) >= min;
  const error = (() => {
    if (packSize.trim() === "" || !whole(packSize, 1)) return "Pack size must be a whole number, 1 or more.";
    if (price.trim() === "" || !(Number(price) >= 0)) return "Enter a price of 0 or more.";
    if (maxTotal.trim() !== "" && !whole(maxTotal, 1)) return "The most the limit can reach must be a whole number, or empty for no cap.";
    if (maxPacks.trim() !== "" && !whole(maxPacks, 1)) return "Most packs must be a whole number, or empty for no cap.";
    return null;
  })();

  const save = () =>
    update.mutate(
      {
        id: rate.id,
        packSize: Number(packSize),
        price: Number(price),
        maxTotal: maxTotal.trim() === "" ? null : Number(maxTotal),
        maxPacks: maxPacks.trim() === "" ? null : Number(maxPacks),
      },
      {
        onSuccess: () => {
          toast.success("Add-on price saved.");
          onClose();
        },
        onError: (err) => toast.error(err instanceof ApiError ? err.message : "Couldn't save the add-on."),
      },
    );

  return (
    <div className="space-y-4 mt-4">
      <p className="text-xs text-muted-foreground">{KIND_LABEL[rate.kind]} on {planName}. Applies to new add-on purchases only.</p>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="rate-pack" className="text-xs">What one pack adds</Label>
          <Input id="rate-pack" type="number" min={1} step={1} value={packSize} onChange={(e) => setPackSize(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="rate-price" className="text-xs">Price per pack (₹)</Label>
          <Input id="rate-price" type="number" min={0} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="rate-total" className="text-xs">Most it can reach</Label>
          <Input id="rate-total" type="number" min={1} step={1} placeholder="No cap" value={maxTotal} onChange={(e) => setMaxTotal(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="rate-packs" className="text-xs">Most packs</Label>
          <Input id="rate-packs" type="number" min={1} step={1} placeholder="No cap" value={maxPacks} onChange={(e) => setMaxPacks(e.target.value)} />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        "Most it can reach" is the plan limit plus packs (for example 2,000 attendees). "Most packs" is a count per event or per plan. Leave either empty for no cap.
      </p>
      {error && <p className="text-xs text-destructive">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={save} disabled={!!error || update.isPending}>{update.isPending ? "Saving..." : "Save add-on"}</Button>
      </div>
    </div>
  );
}

function AddOnRates({ plans }: { plans: CataloguePlan[] }) {
  const { data: rates, isLoading, isError, refetch } = useAddOnRates();
  const [editing, setEditing] = useState<AddOnRateData | null>(null);
  const planName = (code: string) => plans.find((p) => p.code === code)?.name ?? code;

  if (isLoading) return <LoadingState label="Loading add-ons..." />;
  if (isError || !rates) return <ErrorState description="Couldn't load add-on prices." onRetry={() => refetch()} />;

  return (
    <section className="space-y-3" aria-labelledby="addon-rates-heading">
      <div>
        <h2 id="addon-rates-heading" className="text-sm font-semibold">Add-on packs</h2>
        <p className="text-xs text-muted-foreground">What organizers pay for a little more of one limit. Shown on the Pricing page and used at checkout.</p>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {(Object.keys(KIND_LABEL) as AddOnRateData["kind"][]).map((kind) => {
          const rows = rates.filter((r) => r.kind === kind);
          if (rows.length === 0) return null;
          return (
            <div key={kind} className="bg-card border border-border rounded-xl p-5 space-y-2">
              <h3 className="text-sm font-semibold">{KIND_LABEL[kind]}</h3>
              <ul className="divide-y divide-border">
                {rows.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                    <div>
                      <p className="font-medium">{planName(r.planCode)}</p>
                      <p className="text-xs text-muted-foreground">
                        +{r.packSize.toLocaleString("en-IN")} for {formatCurrency(r.price)}
                        {r.maxPacks ? ` · up to ${r.maxPacks} pack${r.maxPacks === 1 ? "" : "s"}` : ""}
                        {r.maxTotal ? ` · reaches at most ${r.maxTotal.toLocaleString("en-IN")}` : ""}
                      </p>
                    </div>
                    <Button variant="outline" size="sm" onClick={() => setEditing(r)} aria-label={`Edit ${KIND_LABEL[kind]} on ${planName(r.planCode)}`}>Edit</Button>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>

      <Sheet open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <SheetContent className="overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Edit add-on price</SheetTitle>
            <SheetDescription>Saved to the live add-on and recorded in the audit log.</SheetDescription>
          </SheetHeader>
          {editing && <EditRate key={editing.id} rate={editing} planName={planName(editing.planCode)} onClose={() => setEditing(null)} />}
        </SheetContent>
      </Sheet>
    </section>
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
                <p className="text-xs text-muted-foreground">{p.code} · {p.billingInterval.replace("_", " ")} · {p.subscriberCount} current subscriber{p.subscriberCount === 1 ? "" : "s"}</p>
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

      <AddOnRates plans={plans} />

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
