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
import { useAddOnRates, useLaunchOffers, usePlanCatalogue, useUpdateAddOnRate, useUpdateCataloguePlan, useUpdateLaunchOffers, type AddOnRateData, type CataloguePlan, type LaunchOffersData } from "@/hooks/platform/usePlatformAdmin";

const LIMITS = [
  { key: "eventLimit", label: "Events" },
  { key: "attendeePerEventLimit", label: "Attendees per event" },
  { key: "visitorLimit", label: "Visitors (all events)" },
  { key: "exhibitorLimit", label: "Exhibitors" },
  { key: "stallLimit", label: "Stalls" },
  { key: "teamMemberLimit", label: "Team members" },
] as const;

type LimitKey = (typeof LIMITS)[number]["key"];

/** Cheapest to dearest, as on the Pricing page; anything unknown goes last. */
const PLAN_ORDER = ["free", "events_monthly", "events_yearly", "basic", "starter", "growth", "growth_annual", "enterprise"];
const planRank = (code: string) => {
  const i = PLAN_ORDER.indexOf(code);
  return i === -1 ? PLAN_ORDER.length : i;
};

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
      <div className="grid grid-cols-2 gap-3 items-end">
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
      <div className="grid grid-cols-2 gap-3 items-end">
        <div>
          <Label htmlFor="rate-pack" className="text-xs">Pack size</Label>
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
          const rows = rates.filter((r) => r.kind === kind).sort((a, b) => planRank(a.planCode) - planRank(b.planCode));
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

/** Date picker value (India time) for an ISO instant. */
const istDate = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

function LaunchOffersForm({ offers }: { offers: LaunchOffersData }) {
  const update = useUpdateLaunchOffers();
  const [enabled, setEnabled] = useState(offers.foundingEnabled);
  const [slots, setSlots] = useState(String(offers.foundingSlotLimit));
  const [percent, setPercent] = useState(String(offers.foundingDiscountPercent));
  const [months, setMonths] = useState(String(offers.foundingDiscountMonths));
  const [freeGrowth, setFreeGrowth] = useState(offers.firstGrowthFree);
  const [annualPrice, setAnnualPrice] = useState(offers.annualLaunchPrice === null ? "" : String(offers.annualLaunchPrice));
  const [deadline, setDeadline] = useState(istDate(offers.annualLaunchDeadline));

  const whole = (v: string, min: number, max: number) => v.trim() !== "" && Number.isInteger(Number(v)) && Number(v) >= min && Number(v) <= max;
  const error = (() => {
    if (!whole(slots, 0, 10000)) return "Founding spots must be a whole number from 0 to 10,000.";
    if (!whole(percent, 1, 90)) return "The discount must be a whole number from 1 to 90.";
    if (!whole(months, 1, 60)) return "Discount length must be 1 to 60 months.";
    if (annualPrice.trim() !== "" && !(Number(annualPrice) >= 0)) return "Enter a launch price of 0 or more, or leave it empty for none.";
    if (annualPrice.trim() !== "" && !deadline) return "Pick the last day the launch price can be bought.";
    return null;
  })();

  const save = () =>
    update.mutate(
      {
        foundingEnabled: enabled,
        foundingSlotLimit: Number(slots),
        foundingDiscountPercent: Number(percent),
        foundingDiscountMonths: Number(months),
        firstGrowthFree: freeGrowth,
        annualLaunchPrice: annualPrice.trim() === "" ? null : Number(annualPrice),
        // Whole last day, India time.
        ...(deadline ? { annualLaunchDeadline: new Date(`${deadline}T23:59:59.999+05:30`).toISOString() } : {}),
      },
      {
        onSuccess: () => toast.success("Launch offers saved."),
        onError: (err) => toast.error(err instanceof ApiError ? err.message : "Couldn't save the launch offers."),
      },
    );

  return (
    <div className="bg-card border border-border rounded-xl p-5 space-y-4">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm font-medium">Founding organizers</p>
          <p className="text-xs text-muted-foreground">
            {offers.foundingClaimed} of {offers.foundingSlotLimit} spots taken. Switching this off stops new founding organizers; existing ones keep their discount.
          </p>
        </div>
        <Switch checked={enabled} onCheckedChange={setEnabled} aria-label="Founding offer on" />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <Label htmlFor="offer-slots" className="text-xs">Founding spots</Label>
          <Input id="offer-slots" type="number" min={0} step={1} value={slots} onChange={(e) => setSlots(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="offer-percent" className="text-xs">Discount (%)</Label>
          <Input id="offer-percent" type="number" min={1} max={90} step={1} value={percent} onChange={(e) => setPercent(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="offer-months" className="text-xs">Lasts (months)</Label>
          <Input id="offer-months" type="number" min={1} max={60} step={1} value={months} onChange={(e) => setMonths(e.target.value)} />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        The discount applies to Basic, Starter and Growth, for every founding organizer from their next purchase. How long it lasts applies to organizers who join from now on.
      </p>
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm font-medium">First Growth event free</p>
          <p className="text-xs text-muted-foreground">Founding organizers' first Growth event costs nothing.</p>
        </div>
        <Switch checked={freeGrowth} onCheckedChange={setFreeGrowth} aria-label="First Growth event free" />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <Label htmlFor="offer-annual" className="text-xs">Growth Annual launch price (₹)</Label>
          <Input id="offer-annual" type="number" min={0} step="0.01" placeholder="No launch price" value={annualPrice} onChange={(e) => setAnnualPrice(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="offer-deadline" className="text-xs">Buy by (last day)</Label>
          <Input id="offer-deadline" type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        The Terms of Service page states the launch offer in its own words. Update it if you change these.
      </p>
      {error && <p className="text-xs text-destructive">{error}</p>}
      <div className="flex justify-end">
        <Button onClick={save} disabled={!!error || update.isPending}>{update.isPending ? "Saving..." : "Save launch offers"}</Button>
      </div>
    </div>
  );
}

function LaunchOffers() {
  const { data, isLoading, isError, refetch } = useLaunchOffers();
  if (isLoading) return <LoadingState label="Loading launch offers..." />;
  if (isError || !data) return <ErrorState description="Couldn't load launch offers." onRetry={() => refetch()} />;
  return (
    <section className="space-y-3" aria-labelledby="launch-offers-heading">
      <div>
        <h2 id="launch-offers-heading" className="text-sm font-semibold">Launch offers</h2>
        <p className="text-xs text-muted-foreground">Discounts on plan purchases. Shown on the Pricing page and applied at checkout.</p>
      </div>
      {/* Keyed on the saved values so the form shows what is stored after a save. */}
      <LaunchOffersForm key={JSON.stringify(data)} offers={data} />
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
        {[...plans].sort((a, b) => Number(b.active) - Number(a.active) || planRank(a.code) - planRank(b.code)).map((p) => (
          <div key={p.id} className="bg-card border border-border rounded-xl p-5 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold">{p.name}</h2>
                <p className="text-xs text-muted-foreground">{p.code}{p.billingInterval === "custom" ? "" : ` · ${p.billingInterval.replace("_", " ")}`}</p>
                <p className="text-xs text-muted-foreground">{p.subscriberCount} current subscriber{p.subscriberCount === 1 ? "" : "s"}</p>
              </div>
              <StatusBadge status={p.active ? "active" : "inactive"} />
            </div>
            <p className="text-2xl font-bold">{p.code === "enterprise" && p.price === 0 ? "Custom quote" : formatCurrency(p.price)}</p>
            <dl className="space-y-1 text-xs">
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

      <LaunchOffers />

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
