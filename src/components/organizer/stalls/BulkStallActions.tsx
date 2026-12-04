import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useBulkDeleteStalls, useBulkUpdateStalls, type BulkStallChange } from "@/hooks/exhibitor/useExhibitions";
import type { StallType } from "@/types/exhibitor";
import { describeSkipped } from "@/lib/stallZones";

export type BulkMode = "price" | "percent" | "type" | "zone" | "size";

const STALL_TYPES: Array<{ value: StallType; label: string }> = [
  { value: "premium", label: "Premium" },
  { value: "standard", label: "Standard" },
  { value: "basic", label: "Basic" },
  { value: "corner", label: "Corner" },
  { value: "island", label: "Island" },
];

const TITLES: Record<BulkMode, string> = {
  price: "Set price",
  percent: "Change price by a percentage",
  type: "Set stall type",
  zone: "Set zone",
  size: "Set size label",
};

interface BulkEditDialogProps {
  mode: BulkMode | null;
  onClose: () => void;
  exhibitionId: string;
  stallIds: string[];
  zones: string[];
  /** Called after a successful request so the page can clear its selection. */
  onDone: () => void;
}

/** Edits one property of the selected stalls. Stalls that are booked or reserved keep their price, type and size. */
export function BulkEditDialog({ mode, onClose, exhibitionId, stallIds, zones, onDone }: BulkEditDialogProps) {
  const update = useBulkUpdateStalls(exhibitionId);
  const [value, setValue] = useState("");
  const [type, setType] = useState<StallType>("standard");
  const [error, setError] = useState("");

  useEffect(() => {
    if (mode) {
      setValue("");
      setType("standard");
      setError("");
    }
  }, [mode]);

  if (!mode) return null;

  function build(): BulkStallChange | string {
    const text = value.trim();
    if (mode === "price") {
      const n = Number(text);
      if (text === "" || !Number.isFinite(n) || n < 0) return "Enter a price of 0 or more.";
      return { set: { price: n } };
    }
    if (mode === "percent") {
      const n = Number(text);
      if (text === "" || !Number.isFinite(n) || n === 0) return "Enter a percentage, for example 10 to raise prices or -15 to lower them.";
      if (n < -90 || n > 500) return "Use a percentage between -90 and 500.";
      return { adjustPricePercent: n };
    }
    if (mode === "type") return { set: { stallType: type } };
    if (mode === "size") return { set: { size: text === "" ? null : text } };
    return { set: { zone: text === "" ? null : text } };
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (update.isPending) return;
    const change = build();
    if (typeof change === "string") return setError(change);
    setError("");
    update.mutate(
      { stallIds, ...change },
      {
        onSuccess: (result) => {
          const note = describeSkipped(result.skipped);
          if (result.updated > 0) toast.success(`Updated ${result.updated} stall${result.updated === 1 ? "" : "s"}.`, note ? { description: note } : undefined);
          else toast.error("No stalls were changed.", note ? { description: note } : undefined);
          if (result.updated > 0) onDone();
          onClose();
        },
        onError: (err) => setError(err instanceof Error ? err.message : "Could not update the stalls."),
      }
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !update.isPending && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{TITLES[mode]}</DialogTitle>
            <DialogDescription>
              Applies to {stallIds.length} selected stall{stallIds.length === 1 ? "" : "s"}.
              {mode === "zone" ? " Zones can be changed on any stall." : " Booked or reserved stalls are left as they are."}
            </DialogDescription>
          </DialogHeader>

          {mode === "type" ? (
            <div className="space-y-2">
              <Label htmlFor="bulk-type">Type</Label>
              <Select value={type} onValueChange={(v) => setType(v as StallType)}>
                <SelectTrigger id="bulk-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STALL_TYPES.map((t) => (
                    <SelectItem key={t.value} value={t.value}>
                      {t.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : (
            <div className="space-y-2">
              <Label htmlFor="bulk-value">
                {mode === "price" ? "New price (₹)" : mode === "percent" ? "Change (%)" : mode === "zone" ? "Zone" : "Size label"}
              </Label>
              <Input
                id="bulk-value"
                autoFocus
                value={value}
                onChange={(e) => setValue(e.target.value)}
                type={mode === "price" || mode === "percent" ? "number" : "text"}
                inputMode={mode === "price" || mode === "percent" ? "decimal" : undefined}
                list={mode === "zone" ? "bulk-zone-options" : undefined}
                maxLength={mode === "zone" ? 60 : mode === "size" ? 40 : undefined}
                min={mode === "price" ? 0 : undefined}
                placeholder={mode === "price" ? "e.g. 15000" : mode === "percent" ? "e.g. 10 or -15" : mode === "zone" ? "e.g. Entrance" : "e.g. 3 x 3 m"}
              />
              {mode === "zone" && (
                <datalist id="bulk-zone-options">
                  {zones.map((z) => (
                    <option key={z} value={z} />
                  ))}
                </datalist>
              )}
              <p className="text-xs text-muted-foreground">
                {mode === "percent"
                  ? "Each stall's own price is changed by this much, so different prices stay in proportion."
                  : mode === "zone" || mode === "size"
                    ? "Leave blank to clear it."
                    : "Every selected stall gets this price."}
              </p>
            </div>
          )}

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={update.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={update.isPending}>
              {update.isPending ? "Applying..." : "Apply"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface BulkDeleteDialogProps {
  open: boolean;
  onClose: () => void;
  exhibitionId: string;
  stallIds: string[];
  onDone: () => void;
}

/** Deletes the selected stalls that were never booked; everything else is kept and reported. */
export function BulkDeleteDialog({ open, onClose, exhibitionId, stallIds, onDone }: BulkDeleteDialogProps) {
  const remove = useBulkDeleteStalls(exhibitionId);
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && !remove.isPending && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            Delete {stallIds.length} stall{stallIds.length === 1 ? "" : "s"}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            This cannot be undone. Stalls that have been booked or reserved, or that sit on a published floor plan, are kept automatically.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={remove.isPending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={remove.isPending}
            onClick={(e) => {
              e.preventDefault();
              remove.mutate(stallIds, {
                onSuccess: (result) => {
                  const note = describeSkipped(result.skipped);
                  if (result.deleted > 0) toast.success(`Deleted ${result.deleted} stall${result.deleted === 1 ? "" : "s"}.`, note ? { description: note } : undefined);
                  else toast.error("No stalls were deleted.", note ? { description: note } : undefined);
                  onDone();
                  onClose();
                },
                onError: (err) => {
                  toast.error(err instanceof Error ? err.message : "Could not delete the stalls.");
                  onClose();
                },
              });
            }}
          >
            {remove.isPending ? "Deleting..." : "Delete stalls"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
