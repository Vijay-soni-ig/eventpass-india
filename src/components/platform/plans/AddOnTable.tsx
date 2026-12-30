import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/loading-state";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useAddOnRates, useUpdateAddOnRate, type AddOnRateData, type CataloguePlan } from "@/hooks/platform/usePlatformAdmin";
import { ApiError } from "@/lib/apiClient";
import { formatInr, PLAN_ORDER } from "@/lib/planCatalogue";

const KINDS: AddOnRateData["kind"][] = ["ATTENDEES", "STALLS", "SEAT", "ANNUAL_EVENT"];
const num = (n: number) => n.toLocaleString("en-IN");

/** "500 attendees for one event", "25 stalls", "1 team seat", "1 more event" */
function whatYouGet(kind: AddOnRateData["kind"], n: number) {
  if (kind === "ATTENDEES") return `${num(n)} attendees for one event`;
  if (kind === "STALLS") return `${num(n)} ${n === 1 ? "stall" : "stalls"}`;
  if (kind === "SEAT") return `${num(n)} team ${n === 1 ? "seat" : "seats"}`;
  return `${num(n)} more ${n === 1 ? "event" : "events"}`;
}

function capText(rate: AddOnRateData) {
  const times = rate.maxPacks ? `can be bought ${rate.maxPacks === 1 ? "once" : `${rate.maxPacks} times`}` : null;
  const text = [rate.maxTotal ? `up to ${num(rate.maxTotal)} in total` : null, times].filter(Boolean).join(", ");
  return text ? text[0].toUpperCase() + text.slice(1) : "No limit";
}

function EditRate({ rate, onClose }: { rate: AddOnRateData; onClose: () => void }) {
  const update = useUpdateAddOnRate();
  const [packSize, setPackSize] = useState(String(rate.packSize));
  const [price, setPrice] = useState(String(rate.price));
  const [maxTotal, setMaxTotal] = useState(rate.maxTotal === null ? "" : String(rate.maxTotal));
  const [maxPacks, setMaxPacks] = useState(rate.maxPacks === null ? "" : String(rate.maxPacks));

  const whole = (v: string) => v.trim() !== "" && Number.isInteger(Number(v)) && Number(v) >= 1;
  const error = (() => {
    if (!whole(packSize)) return "The amount must be a whole number, 1 or more.";
    if (price.trim() === "" || !(Number(price) >= 0)) return "Enter a price of 0 or more.";
    if (maxTotal.trim() !== "" && !whole(maxTotal)) return "The highest total must be a whole number, or empty for no limit.";
    if (maxPacks.trim() !== "" && !whole(maxPacks)) return "The number of times must be a whole number, or empty for no limit.";
    return null;
  })();

  const save = () =>
    update.mutate(
      { id: rate.id, packSize: Number(packSize), price: Number(price), maxTotal: maxTotal.trim() === "" ? null : Number(maxTotal), maxPacks: maxPacks.trim() === "" ? null : Number(maxPacks) },
      {
        onSuccess: () => {
          toast.success("Add-on saved.");
          onClose();
        },
        onError: (err) => toast.error(err instanceof ApiError ? err.message : "Couldn't save the add-on."),
      },
    );

  const boxes = [
    { id: "rate-pack", label: "How many they get", value: packSize, set: setPackSize, placeholder: undefined },
    { id: "rate-price", label: "Price (₹)", value: price, set: setPrice, placeholder: undefined },
    { id: "rate-total", label: "Highest total", value: maxTotal, set: setMaxTotal, placeholder: "No limit" },
    { id: "rate-packs", label: "Times it can be bought", value: maxPacks, set: setMaxPacks, placeholder: "No limit" },
  ];
  return (
    <div className="mt-6 space-y-4">
      <div className="grid grid-cols-2 items-end gap-3">
        {boxes.map((b) => (
          <div key={b.id}>
            <Label htmlFor={b.id} className="text-sm">{b.label}</Label>
            <Input id={b.id} type="number" min={0} step={b.id === "rate-price" ? "0.01" : 1} placeholder={b.placeholder} value={b.value} onChange={(e) => b.set(e.target.value)} />
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">“Highest total” is the plan's own limit plus what was added.</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={save} disabled={!!error || update.isPending}>{update.isPending ? "Saving..." : "Save"}</Button>
      </div>
    </div>
  );
}

/** Every add-on in one list. Organizers see them only when a limit runs out. */
export function AddOnTable({ plans, canManage }: { plans: CataloguePlan[]; canManage: boolean }) {
  const { data: rates, isLoading, isError, refetch } = useAddOnRates();
  const [editing, setEditing] = useState<AddOnRateData | null>(null);
  const planName = (code: string) => plans.find((p) => p.code === code)?.name ?? code;

  if (isLoading) return <LoadingState label="Loading add-ons..." />;
  if (isError || !rates) return <ErrorState description="Couldn't load add-ons." onRetry={() => refetch()} />;

  const rank = (code: string) => (PLAN_ORDER as readonly string[]).indexOf(code);
  const rows = [...rates].sort((a, b) => rank(a.planCode) - rank(b.planCode) || KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));
  const title = (r: AddOnRateData) => `${whatYouGet(r.kind, r.packSize)} on ${planName(r.planCode)}`;

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Offered to an organizer only when a limit is nearly full or reached.</p>
      <ul className="divide-y divide-border rounded-xl border border-border bg-card">
        {rows.map((r) => (
          <li key={r.id} className="grid grid-cols-[1fr_auto] items-center gap-x-4 px-4 py-2.5 text-sm md:grid-cols-[8rem_1fr_7rem_14rem_auto]">
            <span className="font-medium">{planName(r.planCode)}</span>
            <span className="col-start-1 md:col-start-auto">{whatYouGet(r.kind, r.packSize)} <span className="font-semibold md:hidden">{formatInr(r.price)}</span></span>
            <span className="hidden font-semibold md:block">{formatInr(r.price)}</span>
            <span className="col-start-1 text-muted-foreground md:col-start-auto">{capText(r)}</span>
            {canManage && <Button variant="outline" size="sm" className="col-start-2 row-span-3 row-start-1 md:col-start-auto md:row-span-1 md:row-start-auto" onClick={() => setEditing(r)} aria-label={`Change ${title(r)}`}>Change</Button>}
          </li>
        ))}
      </ul>
      <Sheet open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <SheetContent className="overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Change add-on</SheetTitle>
            <SheetDescription>{editing && title(editing)}. New purchases only.</SheetDescription>
          </SheetHeader>
          {editing && <EditRate key={editing.id} rate={editing} onClose={() => setEditing(null)} />}
        </SheetContent>
      </Sheet>
    </div>
  );
}
