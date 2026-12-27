import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { hallNameOf, hallOf } from "@/components/floorplan/hallPlaces";
import { useHallSignCodes } from "@/hooks/organizer/useLiveStalls";
import type { PublicFloorPlan } from "@/hooks/usePublicExhibitions";
import { startPrintWindow } from "@/lib/printFloorPlan";
import { buildSignsHtml, hallSigns } from "@/lib/printHallSigns";

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

/** Prints "You are here" signs with QR codes for this hall: large ones for entrances and services, or small ones per stall. */
export function HallSignsDialog({ open, onOpenChange, exhibitionId, exhibitionName, plan }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  exhibitionId: string;
  exhibitionName: string;
  /** The published plan: only its places are on the visitors' map. */
  plan: PublicFloorPlan;
}) {
  const signs = useMemo(() => {
    if (!open) return [];
    const { places, scene } = hallOf(plan);
    return hallSigns(places, scene);
  }, [open, plan]);
  const places = signs.filter((s) => s.kind === "place");
  const stalls = signs.filter((s) => s.kind === "stall");
  const [picked, setPicked] = useState<"place" | "stall" | null>(null);
  const kind = picked ?? (places.length > 0 ? "place" : "stall");
  const chosen = kind === "place" ? places : stalls;
  const codes = useHallSignCodes(exhibitionId);

  const print = async () => {
    // Opened by the press itself: a window opened after the codes arrive would be blocked.
    const page = startPrintWindow();
    if (!page) {
      toast.error("Your browser blocked the print window. Allow pop-ups for this site and try again.");
      return;
    }
    try {
      const made = await codes.mutateAsync(chosen.map((s) => s.link));
      page.print(buildSignsHtml(exhibitionName, hallNameOf(plan), chosen, made));
      onOpenChange(false);
    } catch (error) {
      page.close();
      toast.error(error instanceof Error ? error.message : "Could not make the signs");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Print &quot;You are here&quot; signs</DialogTitle>
          <DialogDescription>
            Visitors scan the code on a sign to see where they are on the hall map and get directions to any stall. Print them again if you move or remove stalls.
          </DialogDescription>
        </DialogHeader>
        <RadioGroup value={kind} onValueChange={(value) => setPicked(value as "place" | "stall")} aria-label="Which signs" className="gap-3">
          <div className="flex items-start gap-3">
            <RadioGroupItem value="place" id="signs-place" className="mt-0.5" disabled={places.length === 0} />
            <Label htmlFor="signs-place" className="space-y-1 leading-normal">
              Entrances and services
              <span className="block font-normal text-muted-foreground">
                {places.length > 0 ? `${plural(places.length, "sign")}, one to an A4 page` : "None on this plan yet. Add entrances, restrooms or an info desk in the Editor tab."}
              </span>
            </Label>
          </div>
          <div className="flex items-start gap-3">
            <RadioGroupItem value="stall" id="signs-stall" className="mt-0.5" disabled={stalls.length === 0} />
            <Label htmlFor="signs-stall" className="space-y-1 leading-normal">
              Every stall
              <span className="block font-normal text-muted-foreground">{plural(stalls.length, "sign")}, six to an A4 page</span>
            </Label>
          </div>
        </RadioGroup>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={codes.isPending}>
            Cancel
          </Button>
          <Button type="button" onClick={() => void print()} disabled={chosen.length === 0 || codes.isPending}>
            {codes.isPending ? "Preparing..." : `Print ${plural(chosen.length, "sign")}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
