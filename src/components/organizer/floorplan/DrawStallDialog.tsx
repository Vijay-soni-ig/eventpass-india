import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { GenerateStallsInput } from "@/hooks/organizer/useFloorPlanLayout";

export interface DrawStallValues {
  code: string;
  stallType: GenerateStallsInput["stallType"];
  size?: string;
  price: number;
}

/** "A-07" -> "A-08", "12" -> "13"; anything without a trailing number gets no suggestion. */
function nextStallCode(code: string | undefined): string {
  const match = code?.match(/^(.*?)(\d+)$/);
  if (!match) return "";
  return `${match[1]}${String(Number(match[2]) + 1).padStart(match[2].length, "0")}`;
}

interface DrawStallDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  existingCodes: string[];
  /** The previous drawn stall: its type, size and price carry over and its code is incremented. */
  defaults: DrawStallValues | null;
  pending: boolean;
  onSubmit: (values: DrawStallValues) => void;
}

export function DrawStallDialog({ open, onOpenChange, existingCodes, defaults, pending, onSubmit }: DrawStallDialogProps) {
  const [code, setCode] = useState(() => nextStallCode(defaults?.code));
  const [stallType, setStallType] = useState<GenerateStallsInput["stallType"]>(defaults?.stallType ?? "standard");
  const [size, setSize] = useState(defaults?.size ?? "");
  const [price, setPrice] = useState(defaults ? String(defaults.price) : "");

  const trimmedCode = code.trim();
  const priceValue = price.trim() === "" ? NaN : Number(price);
  const problem = useMemo(() => {
    if (!trimmedCode) return "Enter a code for this stall.";
    if (trimmedCode.length > 40) return "The code can be at most 40 characters.";
    if (existingCodes.some((c) => c.trim().toLowerCase() === trimmedCode.toLowerCase())) {
      return `A stall with the code "${trimmedCode}" already exists.`;
    }
    if (!Number.isFinite(priceValue) || priceValue < 0) return "Enter a price (0 or more).";
    return null;
  }, [trimmedCode, priceValue, existingCodes]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (problem || pending) return;
    onSubmit({ code: trimmedCode, stallType, size: size.trim() || undefined, price: priceValue });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <form onSubmit={handleSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>New stall</DialogTitle>
            <DialogDescription>
              Create a stall at the rectangle you drew. It is added to this draft plan and stays unpublished until you publish.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="draw-code">Stall code</Label>
              <Input id="draw-code" value={code} maxLength={40} autoFocus onChange={(e) => setCode(e.target.value)} placeholder="A-01" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="draw-type">Type</Label>
              <Select value={stallType} onValueChange={(v) => setStallType(v as GenerateStallsInput["stallType"])}>
                <SelectTrigger id="draw-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="premium">Premium</SelectItem>
                  <SelectItem value="standard">Standard</SelectItem>
                  <SelectItem value="basic">Basic</SelectItem>
                  <SelectItem value="corner">Corner</SelectItem>
                  <SelectItem value="island">Island</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="draw-price">Price (₹)</Label>
              <Input id="draw-price" type="number" min={0} value={price} onChange={(e) => setPrice(e.target.value)} placeholder="e.g. 15000" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="draw-size">Size label (optional)</Label>
              <Input id="draw-size" value={size} maxLength={40} onChange={(e) => setSize(e.target.value)} placeholder="3x3 m" />
            </div>
          </div>

          {problem && trimmedCode !== "" && (
            <p className="text-sm text-destructive" role="alert">
              {problem}
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={!!problem || pending}>
              {pending ? "Creating..." : "Create stall"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
