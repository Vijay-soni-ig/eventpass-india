import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useCreateStall, useUpdateStall } from "@/hooks/exhibitor/useExhibitions";
import { Checkbox } from "@/components/ui/checkbox";
import { STALL_FEATURES, STALL_FEATURE_LABELS } from "@/lib/stallFeatures";
import type { Stall, StallType } from "@/types/exhibitor";

interface StallFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  exhibitions: Array<{ id: string; name: string }>;
  /** Exhibition preselected when adding a stall. */
  defaultExhibitionId?: string;
  /** When set, the dialog edits this stall; otherwise it creates a new one. */
  stall?: (Stall & { exhibitionId: string }) | null;
  /** Zones already used in this exhibition, offered as suggestions. */
  zones?: string[];
}

const STALL_TYPES: Array<{ value: StallType; label: string }> = [
  { value: "premium", label: "Premium" },
  { value: "standard", label: "Standard" },
  { value: "basic", label: "Basic" },
  { value: "corner", label: "Corner" },
  { value: "island", label: "Island" },
];

export function StallFormDialog({ open, onOpenChange, exhibitions, defaultExhibitionId, stall, zones = [] }: StallFormDialogProps) {
  const isEdit = !!stall;
  const [exhibitionId, setExhibitionId] = useState(defaultExhibitionId ?? "");
  const [code, setCode] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [stallType, setStallType] = useState<StallType>("standard");
  const [size, setSize] = useState("");
  const [zone, setZone] = useState("");
  const [features, setFeatures] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [price, setPrice] = useState("");
  const [error, setError] = useState<string | null>(null);

  const targetExhibitionId = stall?.exhibitionId ?? exhibitionId;
  const createStall = useCreateStall(targetExhibitionId);
  const updateStall = useUpdateStall(targetExhibitionId);
  const several = !isEdit && Number(quantity) > 1;
  const pending = createStall.isPending || updateStall.isPending;

  // The server only lets a free, never-booked stall change code/type/size/price.
  // Locking the fields here is a courtesy; the API is what enforces it.
  const commercialLocked = isEdit && stall!.status !== "available";

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (stall) {
      setCode(stall.code ?? "");
      setStallType(stall.stallType ?? "standard");
      setSize(stall.size ?? "");
      setZone(stall.zone ?? "");
      setFeatures(stall.features ?? []);
      setNote(stall.note ?? "");
      setPrice(String(Number(stall.price)));
    } else {
      setExhibitionId(defaultExhibitionId ?? exhibitions[0]?.id ?? "");
      setCode("");
      setQuantity("1");
      setStallType("standard");
      setSize("");
      setZone("");
      setFeatures([]);
      setNote("");
      setPrice("");
    }
  }, [open, stall, defaultExhibitionId, exhibitions]);

  const handleSubmit = () => {
    if (pending) return;
    if (!targetExhibitionId) return setError("Choose an exhibition.");
    const priceNumber = Number(price);
    if (price.trim() === "" || !Number.isFinite(priceNumber) || priceNumber < 0) return setError("Enter a price of 0 or more.");
    const count = stall ? 1 : Number(quantity);
    if (!Number.isInteger(count) || count < 1 || count > 200) return setError("Enter how many stalls to add, from 1 to 200.");
    setError(null);

    const onError = (err: unknown) => setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");

    if (stall) {
      updateStall.mutate(
        // A reserved or sold stall only accepts a zone change; the rest is locked by the server.
        commercialLocked
          ? { id: stall.id, zone: zone.trim() || null, features, note: note.trim() || null }
          : { id: stall.id, code: code.trim(), stallType, size: size.trim(), zone: zone.trim() || null, features, note: note.trim() || null, price: priceNumber },
        {
          onSuccess: () => {
            toast.success("Stall updated");
            onOpenChange(false);
          },
          onError,
        },
      );
    } else {
      createStall.mutate(
        { quantity: count, code: (!several && code.trim()) || undefined, stallType, size: size.trim() || undefined, zone: zone.trim() || null, features, note: note.trim() || null, price: priceNumber },
        {
          onSuccess: () => {
            toast.success(count === 1 ? "Stall added" : `${count} stalls added`);
            onOpenChange(false);
          },
          onError,
        },
      );
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit stall" : "Add stalls"}</DialogTitle>
          <DialogDescription>
            {commercialLocked
              ? "This stall is reserved or sold, so its code, type, size and price are locked. You can still change its zone, facilities and note."
              : "Stall type, size and price are what exhibitors see when they choose a stall."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {!isEdit && (
            <div className="space-y-2">
              <Label htmlFor="stall-exhibition">Exhibition</Label>
              <Select value={exhibitionId} onValueChange={setExhibitionId}>
                <SelectTrigger id="stall-exhibition">
                  <SelectValue placeholder="Select exhibition" />
                </SelectTrigger>
                <SelectContent>
                  {exhibitions.map((e) => (
                    <SelectItem key={e.id} value={e.id}>
                      {e.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="grid grid-cols-2 gap-4">
            {!isEdit && (
              <div className="space-y-2">
                <Label htmlFor="stall-quantity">How many</Label>
                <Input id="stall-quantity" type="number" inputMode="numeric" min={1} max={200} step={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="stall-code">Stall code</Label>
              <Input id="stall-code" placeholder={several ? "Numbered for you" : "e.g. A-01"} value={several ? "" : code} onChange={(e) => setCode(e.target.value)} disabled={commercialLocked || several} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="stall-type">Type</Label>
              <Select value={stallType} onValueChange={(v) => setStallType(v as StallType)} disabled={commercialLocked}>
                <SelectTrigger id="stall-type">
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
            <div className="space-y-2">
              <Label htmlFor="stall-size">Size</Label>
              <Input id="stall-size" placeholder="e.g. 4x4m" value={size} onChange={(e) => setSize(e.target.value)} disabled={commercialLocked} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="stall-price">Price (₹)</Label>
              <Input
                id="stall-price"
                type="number"
                min={0}
                inputMode="decimal"
                placeholder="0"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                disabled={commercialLocked}
              />
            </div>
            <div className="col-span-2 space-y-2">
              <Label htmlFor="stall-zone">Zone (optional)</Label>
              <Input
                id="stall-zone"
                list="stall-zone-options"
                maxLength={60}
                placeholder="e.g. Entrance, Hall A north"
                value={zone}
                onChange={(e) => setZone(e.target.value)}
              />
              <datalist id="stall-zone-options">
                {zones.map((z) => (
                  <option key={z} value={z} />
                ))}
              </datalist>
              <p className="text-xs text-muted-foreground">Zones get their own colour on the map and can be priced together.</p>
            </div>
            <fieldset className="col-span-2 space-y-2">
              <legend className="text-sm font-medium">Facilities (optional)</legend>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {STALL_FEATURES.map((feature) => (
                  <div key={feature} className="flex min-h-11 items-center gap-2 sm:min-h-0">
                    <Checkbox
                      id={`stall-feature-${feature}`}
                      checked={features.includes(feature)}
                      onCheckedChange={(checked) => setFeatures((current) => (checked ? [...current, feature] : current.filter((f) => f !== feature)))}
                    />
                    <Label htmlFor={`stall-feature-${feature}`} className="font-normal">
                      {STALL_FEATURE_LABELS[feature]}
                    </Label>
                  </div>
                ))}
              </div>
            </fieldset>
            <div className="col-span-2 space-y-2">
              <Label htmlFor="stall-note">Note for exhibitors (optional)</Label>
              <Input id="stall-note" maxLength={200} placeholder="e.g. Pillar on the left side" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={pending}>
            {pending ? "Saving..." : isEdit ? "Save changes" : several ? `Add ${quantity} stalls` : "Add stall"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
