import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/loading-state";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { StatusBadge } from "@/components/ui/status-badge";
import { Switch } from "@/components/ui/switch";
import { useLaunchOffers, useUpdateLaunchOffers, type CataloguePlan, type LaunchOffersData } from "@/hooks/platform/usePlatformAdmin";
import { ApiError } from "@/lib/apiClient";
import { formatDeadline, foundingOfferText } from "@/lib/livePlans";
import { formatInr } from "@/lib/planCatalogue";
import { previewPlan } from "./planChanges";

/** Date box value (India time) for an ISO instant. */
const istDate = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const whole = (v: string, min: number, max: number) => v.trim() !== "" && Number.isInteger(Number(v)) && Number(v) >= min && Number(v) <= max;

function useSave(onClose: () => void) {
  const update = useUpdateLaunchOffers();
  const save = (data: Partial<Omit<LaunchOffersData, "foundingClaimed">>) =>
    update.mutate(data, {
      onSuccess: () => {
        toast.success("Launch offer saved.");
        onClose();
      },
      onError: (err) => toast.error(err instanceof ApiError ? err.message : "Couldn't save the launch offer."),
    });
  return { save, saving: update.isPending };
}

function NumberBox({ id, label, value, onChange, placeholder }: { id: string; label: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div>
      <Label htmlFor={id} className="text-sm">{label}</Label>
      <Input id={id} type="number" min={0} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function SwitchRow({ id, label, checked, onChange }: { id: string; label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <Label htmlFor={id} className="text-sm">{label}</Label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

function Actions({ error, saving, onSave, onClose }: { error: string | null; saving: boolean; onSave: () => void; onClose: () => void }) {
  return (
    <>
      <p className="text-xs text-muted-foreground">The Terms of Service describe the launch offer in their own words. Update them if you change it.</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={onSave} disabled={!!error || saving}>{saving ? "Saving..." : "Save"}</Button>
      </div>
    </>
  );
}

function FoundingForm({ offers, growth, onClose }: { offers: LaunchOffersData; growth: string; onClose: () => void }) {
  const { save, saving } = useSave(onClose);
  const [enabled, setEnabled] = useState(offers.foundingEnabled);
  const [slots, setSlots] = useState(String(offers.foundingSlotLimit));
  const [percent, setPercent] = useState(String(offers.foundingDiscountPercent));
  const [months, setMonths] = useState(String(offers.foundingDiscountMonths));
  const [freeGrowth, setFreeGrowth] = useState(offers.firstGrowthFree);
  const error = !whole(slots, 0, 10000) ? "Places must be a whole number from 0 to 10,000."
    : !whole(percent, 1, 90) ? "The discount must be a whole number from 1 to 90."
    : !whole(months, 1, 60) ? "The discount can last 1 to 60 months." : null;
  return (
    <div className="mt-6 space-y-4">
      <SwitchRow id="offer-on" label="Offer is on" checked={enabled} onChange={setEnabled} />
      <div className="grid grid-cols-3 items-end gap-3">
        <NumberBox id="offer-slots" label="Places" value={slots} onChange={setSlots} />
        <NumberBox id="offer-percent" label="Discount (%)" value={percent} onChange={setPercent} />
        <NumberBox id="offer-months" label="Months" value={months} onChange={setMonths} />
      </div>
      <SwitchRow id="offer-free" label={`First ${growth} event free`} checked={freeGrowth} onChange={setFreeGrowth} />
      <p className="text-sm text-muted-foreground">Organizers who already have the offer keep it when it is switched off.</p>
      <Actions error={error} saving={saving} onClose={onClose} onSave={() => save({ foundingEnabled: enabled, foundingSlotLimit: Number(slots), foundingDiscountPercent: Number(percent), foundingDiscountMonths: Number(months), firstGrowthFree: freeGrowth })} />
    </div>
  );
}

function AnnualForm({ offers, onClose }: { offers: LaunchOffersData; onClose: () => void }) {
  const { save, saving } = useSave(onClose);
  const [price, setPrice] = useState(offers.annualLaunchPrice === null ? "" : String(offers.annualLaunchPrice));
  const [deadline, setDeadline] = useState(istDate(offers.annualLaunchDeadline));
  const error = price.trim() === "" ? null : !(Number(price) >= 0) ? "Enter a price of 0 or more, or leave it empty." : !deadline ? "Pick the last day." : null;
  return (
    <div className="mt-6 space-y-4">
      <NumberBox id="offer-annual" label="Launch price (₹)" placeholder="No launch price" value={price} onChange={setPrice} />
      <div>
        <Label htmlFor="offer-deadline" className="text-sm">Last day to buy</Label>
        <Input id="offer-deadline" type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
      </div>
      {/* The whole last day counts, in India time. */}
      <Actions error={error} saving={saving} onClose={onClose} onSave={() => save({ annualLaunchPrice: price.trim() === "" ? null : Number(price), ...(deadline ? { annualLaunchDeadline: new Date(`${deadline}T23:59:59.999+05:30`).toISOString() } : {}) })} />
    </div>
  );
}

export function LaunchOffers({ plans, canManage }: { plans: CataloguePlan[]; canManage: boolean }) {
  const { data: offers, isLoading, isError, refetch } = useLaunchOffers();
  const [editing, setEditing] = useState<"founding" | "annual" | null>(null);
  if (isLoading) return <LoadingState label="Loading launch offers..." />;
  if (isError || !offers) return <ErrorState description="Couldn't load launch offers." onRetry={() => refetch()} />;

  const live = plans.filter((p) => p.active).map((p) => previewPlan(p));
  const growth = plans.find((p) => p.code === "growth")?.name ?? "Growth";
  const annual = plans.find((p) => p.code === "growth_annual");
  const founding = foundingOfferText({ founding: { slotLimit: offers.foundingSlotLimit, discountPercent: offers.foundingDiscountPercent, discountMonths: offers.foundingDiscountMonths, firstGrowthFree: offers.firstGrowthFree }, annual: null }, live);
  const full = offers.foundingClaimed >= offers.foundingSlotLimit;
  const annualOver = new Date(offers.annualLaunchDeadline) < new Date();
  const annualOn = offers.annualLaunchPrice !== null && !annualOver;

  const row = (key: "founding" | "annual", title: string, on: boolean, text: ReactNode, note?: string) => (
    <li className="flex items-start justify-between gap-4 p-4">
      <div className="space-y-1 text-sm">
        <h3 className="flex flex-wrap items-center gap-2 font-semibold">{title} <StatusBadge status={on ? "active" : "inactive"} label={on ? "On" : "Off"} /></h3>
        <p>{text}</p>
        {note && <p className="text-muted-foreground">{note}</p>}
      </div>
      {canManage && <Button variant="outline" size="sm" onClick={() => setEditing(key)} aria-label={`Change ${title}`}>Change</Button>}
    </li>
  );

  return (
    <>
      <ul className="divide-y divide-border rounded-xl border border-border bg-card">
        {row("founding", "First organizers", offers.foundingEnabled && !full, founding ?? "None of the plans in this offer is on sale.",
          full ? "Every place is taken, so the website no longer shows it." : `${offers.foundingClaimed.toLocaleString("en-IN")} of ${offers.foundingSlotLimit.toLocaleString("en-IN")} places taken.`)}
        {annual && row("annual", `${annual.name} launch price`, annualOn,
          offers.annualLaunchPrice === null ? "No launch price." : `${formatInr(offers.annualLaunchPrice)} instead of ${formatInr(annual.price)} for the first year, if paid by ${formatDeadline(offers.annualLaunchDeadline)}.`,
          offers.annualLaunchPrice !== null && annualOver ? "The last day has passed." : undefined)}
      </ul>
      <Sheet open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <SheetContent className="overflow-y-auto">
          <SheetHeader>
            <SheetTitle>{editing === "annual" ? `Change ${annual?.name} launch price` : "Change first organizers offer"}</SheetTitle>
            <SheetDescription>Shown on the website and taken off when an organizer pays.</SheetDescription>
          </SheetHeader>
          {editing === "founding" && <FoundingForm offers={offers} growth={growth} onClose={() => setEditing(null)} />}
          {editing === "annual" && <AnnualForm offers={offers} onClose={() => setEditing(null)} />}
        </SheetContent>
      </Sheet>
    </>
  );
}
