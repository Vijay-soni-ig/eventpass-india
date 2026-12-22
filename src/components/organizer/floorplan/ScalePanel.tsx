import { useEffect, useState, type MutableRefObject } from "react";
import { Ruler } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useApplyPlanScale, useUpdateFloorPlan, type FloorPlan } from "@/hooks/organizer/useFloorPlanLayout";
import { describeSkipped } from "@/lib/stallZones";
import { PRICE_ROUNDING_STEPS, formatArea, metresPerUnitFromLength, readScale, stallAreaSqm } from "@/lib/planScale";
import { formatMoney } from "@/lib/money";

type Method = "plan" | "stall" | "direct";

interface ScalePanelProps {
  exhibitionId: string;
  plan: FloorPlan;
  editable: boolean;
  /** Whether the user may change stall prices and sizes (needed for the apply step). */
  canManageStalls: boolean;
  versionRef: MutableRefObject<number>;
  /** Width, in canvas units, of the one stall that is selected; null when none or several are. */
  selectedStallWidth: number | null;
  /** Number of stalls on the plan (for the apply step's wording). */
  stallCount: number;
}

const toPositive = (text: string): number | null => {
  const n = Number(text);
  return text.trim() !== "" && Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * Tells the plan how big it really is, so stalls get real areas, size labels and per-square-metre prices.
 * The organizer measures one thing they know (the hall's width, one stall's width, or the scale itself).
 */
export function ScalePanel({ exhibitionId, plan, editable, canManageStalls, versionRef, selectedStallWidth, stallCount }: ScalePanelProps) {
  const canvasWidth = Number(plan.canvasWidth);
  const canvasHeight = Number(plan.canvasHeight);
  const scale = readScale(plan.scaleMetresPerUnit);
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState<Method>("plan");
  const [metres, setMetres] = useState("");
  const [direct, setDirect] = useState("");
  const [rate, setRate] = useState("");
  const [rounding, setRounding] = useState("100");
  const [writeSizes, setWriteSizes] = useState(true);
  const [error, setError] = useState("");
  const updatePlan = useUpdateFloorPlan(exhibitionId, plan.id);
  const apply = useApplyPlanScale(exhibitionId, plan.id);

  useEffect(() => {
    if (open) {
      setError("");
      setMetres("");
      setDirect(scale ? String(scale) : "");
      setMethod(selectedStallWidth ? "stall" : "plan");
    }
    // Only when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const preview = (() => {
    if (method === "plan") return metresPerUnitFromLength(Number(metres), canvasWidth);
    if (method === "stall") return selectedStallWidth ? metresPerUnitFromLength(Number(metres), selectedStallWidth) : null;
    return toPositive(direct);
  })();

  async function save(next: number | null) {
    setError("");
    try {
      const result = await updatePlan.mutateAsync({ expectedVersion: versionRef.current, scaleMetresPerUnit: next });
      if (typeof result?.version === "number") versionRef.current = result.version;
      toast.success(next === null ? "Scale cleared" : "Scale saved");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the scale.");
    }
  }

  function applyToStalls() {
    const ratePerSqm = rate.trim() === "" ? undefined : Number(rate);
    if (ratePerSqm !== undefined && (!Number.isFinite(ratePerSqm) || ratePerSqm < 0)) return setError("Enter a price per square metre of 0 or more.");
    if (ratePerSqm === undefined && !writeSizes) return setError("Enter a price per square metre, tick the size labels, or both.");
    setError("");
    apply.mutate(
      { ...(ratePerSqm !== undefined ? { pricePerSqm: ratePerSqm, roundTo: Number(rounding) } : {}), setSizeLabels: writeSizes },
      {
        onSuccess: (result) => {
          const note = describeSkipped(result.skipped);
          if (result.updated > 0) toast.success(`Updated ${result.updated} stall${result.updated === 1 ? "" : "s"}.`, note ? { description: note } : undefined);
          else toast.error("No stalls were changed.", note ? { description: note } : undefined);
        },
        onError: (err) => setError(err instanceof Error ? err.message : "Could not update the stalls."),
      }
    );
  }

  if (!editable && !scale) return null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline">
          <Ruler className="w-4 h-4 mr-1" />
          {scale ? "Scale" : "Set scale"}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Plan scale</DialogTitle>
          <DialogDescription>
            {scale
              ? `Right now the plan is about ${formatArea(canvasWidth * scale * (canvasHeight * scale))} (${Math.round(canvasWidth * scale * 10) / 10} x ${Math.round(canvasHeight * scale * 10) / 10} m). Stalls show real sizes and areas.`
              : "Tell the plan how big it really is. Stalls then get real areas and sizes, and you can price them per square metre."}
          </DialogDescription>
        </DialogHeader>

        {editable && (
          <div className="space-y-3">
            <div className="space-y-2">
              <Label>Measure from</Label>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Measure from">
                <Button type="button" size="sm" variant={method === "plan" ? "secondary" : "outline"} aria-pressed={method === "plan"} onClick={() => setMethod("plan")}>
                  Hall width
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={method === "stall" ? "secondary" : "outline"}
                  aria-pressed={method === "stall"}
                  disabled={!selectedStallWidth}
                  title={selectedStallWidth ? undefined : "Select one stall on the plan first"}
                  onClick={() => setMethod("stall")}
                >
                  A stall's width
                </Button>
                <Button type="button" size="sm" variant={method === "direct" ? "secondary" : "outline"} aria-pressed={method === "direct"} onClick={() => setMethod("direct")}>
                  Enter scale
                </Button>
              </div>
            </div>

            {method === "direct" ? (
              <div className="space-y-1.5">
                <Label htmlFor="scale-direct">Metres per canvas unit</Label>
                <Input id="scale-direct" type="number" min={0} step="any" value={direct} onChange={(e) => setDirect(e.target.value)} placeholder="e.g. 0.05" />
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="scale-metres">{method === "plan" ? `Real width of the whole plan (metres, drawn ${Math.round(canvasWidth)} units wide)` : `Real width of the selected stall (metres, drawn ${Math.round(selectedStallWidth ?? 0)} units wide)`}</Label>
                <Input id="scale-metres" type="number" min={0} step="any" value={metres} onChange={(e) => setMetres(e.target.value)} placeholder={method === "plan" ? "e.g. 60" : "e.g. 3"} />
              </div>
            )}

            <p className="text-xs text-muted-foreground" aria-live="polite">
              {preview
                ? `One canvas unit = ${Number(preview.toPrecision(3))} m. A 100 x 60 unit stall would be ${formatArea(stallAreaSqm(100, 60, preview))}.`
                : "Enter a measurement to see the result."}
            </p>

            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" disabled={!preview || updatePlan.isPending} onClick={() => preview && void save(preview)}>
                {updatePlan.isPending ? "Saving..." : "Save scale"}
              </Button>
              {scale && (
                <Button type="button" size="sm" variant="ghost" disabled={updatePlan.isPending} onClick={() => void save(null)}>
                  Clear scale
                </Button>
              )}
            </div>
          </div>
        )}

        {scale && canManageStalls && (
          <div className="space-y-3 border-t border-border pt-4">
            <div>
              <h4 className="text-sm font-semibold">Use the scale on your stalls</h4>
              <p className="text-xs text-muted-foreground">
                Applies to the {stallCount} stall{stallCount === 1 ? "" : "s"} on this plan. Booked or reserved stalls keep their price and size.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="scale-rate">Price per sq m (₹, optional)</Label>
                <Input id="scale-rate" type="number" min={0} inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="e.g. 1500" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="scale-round">Round prices to</Label>
                <Select value={rounding} onValueChange={setRounding} disabled={rate.trim() === ""}>
                  <SelectTrigger id="scale-round">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PRICE_ROUNDING_STEPS.map((step) => (
                      <SelectItem key={step} value={String(step)}>
                        {formatMoney(step)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Checkbox id="scale-sizes" checked={writeSizes} onCheckedChange={(checked) => setWriteSizes(checked === true)} />
              <Label htmlFor="scale-sizes" className="text-sm font-normal">
                Write each stall's size (for example "3 x 4.5 m")
              </Label>
            </div>
            <Button type="button" size="sm" onClick={applyToStalls} disabled={apply.isPending || stallCount === 0}>
              {apply.isPending ? "Applying..." : "Apply to stalls"}
            </Button>
          </div>
        )}

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
