import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { numberInOrder, type OwnValues } from "./importGroup";

interface ImportGroupBarProps {
  count: number;
  /** How many of them are ticked; only those can be numbered or given a type and price. */
  ticked: number;
  /** Ticked stalls of the group that exist already and so keep their own type and price. */
  existing: number;
  /** Some stall of the group has its own type or price. */
  hasOwnValues: boolean;
  maxPrice: number;
  disabled: boolean;
  onTick: (include: boolean) => void;
  onNumber: (codes: string[]) => void;
  /** Null takes the stalls' own type and price away again. */
  onValues: (values: OwnValues | null) => void;
  onClear: () => void;
}

/** What can be done to a group of stalls of an import at once. */
export function ImportGroupBar({ count, ticked, existing, hasOwnValues, maxPrice, disabled, onTick, onNumber, onValues, onClear }: ImportGroupBarProps) {
  const [first, setFirst] = useState("");
  const [stallType, setStallType] = useState<NonNullable<OwnValues["stallType"]> | "keep">("keep");
  const [price, setPrice] = useState("");

  const codes = numberInOrder(first, ticked);
  const priceValue = price.trim() === "" ? undefined : Number(price);
  const priceOk = priceValue === undefined || (Number.isFinite(priceValue) && priceValue >= 0 && priceValue <= maxPrice);
  const canNumber = !disabled && ticked > 0 && codes !== null;
  const canApply = !disabled && ticked > existing && priceOk && (priceValue !== undefined || stallType !== "keep");

  function applyNumbers() {
    if (canNumber && codes) onNumber(codes);
  }
  function applyValues() {
    if (!canApply) return;
    onValues({ ...(stallType !== "keep" ? { stallType } : {}), ...(priceValue !== undefined ? { price: priceValue } : {}) });
    // The next group starts empty, so it does not get this one's values by accident.
    setStallType("keep");
    setPrice("");
  }
  // Enter applies the field it is pressed in; it must not submit the whole import.
  const onEnter = (apply: () => void) => (e: React.KeyboardEvent) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    apply();
  };

  return (
    <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-3" role="group" aria-label="Selected group">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium" role="status">
          Group of {count} {count === 1 ? "stall" : "stalls"}
        </p>
        <div className="flex flex-wrap gap-1">
          <Button type="button" variant="outline" size="sm" disabled={disabled || ticked === count} onClick={() => onTick(true)}>
            Tick
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={disabled || ticked === 0} onClick={() => onTick(false)}>
            Untick
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={onClear}>
            Clear group
          </Button>
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="import-group-first">Number them from</Label>
        <div className="flex gap-2">
          <Input id="import-group-first" value={first} maxLength={40} placeholder="A-101" className="flex-1" onChange={(e) => setFirst(e.target.value)} onKeyDown={onEnter(applyNumbers)} />
          <Button type="button" variant="outline" disabled={!canNumber} onClick={applyNumbers}>
            Number in order
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {first.trim() !== "" && codes === null
            ? "End the first number with digits, like A-101."
            : codes && codes.length > 1
              ? `${codes[0]} to ${codes[codes.length - 1]}, row by row, left to right.`
              : "Row by row, left to right. Only ticked stalls are numbered."}
        </p>
      </div>
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-28 flex-1 space-y-1.5">
            <Label htmlFor="import-group-type">Type</Label>
            <Select value={stallType} onValueChange={(v) => setStallType(v as typeof stallType)}>
              <SelectTrigger id="import-group-type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="keep">Keep</SelectItem>
                <SelectItem value="premium">Premium</SelectItem>
                <SelectItem value="standard">Standard</SelectItem>
                <SelectItem value="basic">Basic</SelectItem>
                <SelectItem value="corner">Corner</SelectItem>
                <SelectItem value="island">Island</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="min-w-28 flex-1 space-y-1.5">
            <Label htmlFor="import-group-price">Price (₹)</Label>
            <Input id="import-group-price" type="number" min={0} max={maxPrice} value={price} placeholder="Keep" aria-invalid={!priceOk} onChange={(e) => setPrice(e.target.value)} onKeyDown={onEnter(applyValues)} />
          </div>
          <Button type="button" variant="outline" disabled={!canApply} onClick={applyValues}>
            Apply
          </Button>
        </div>
        {!priceOk && <p className="text-xs text-destructive">Enter a price from 0 to {maxPrice.toLocaleString("en-IN")}.</p>}
        {existing > 0 && <p className="text-xs text-muted-foreground">Stalls you already have keep their own type and price.</p>}
        {hasOwnValues && (
          <button type="button" className="text-xs underline underline-offset-2" disabled={disabled} onClick={() => onValues(null)}>
            Use the type and price for all again
          </button>
        )}
      </div>
    </div>
  );
}
