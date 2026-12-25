import { useState } from "react";
import { Download, Printer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ApiError } from "@/lib/apiClient";
import { badgePdfPath, downloadBadgePdf, printBadgePdf, type BadgeFilter } from "@/lib/badgePrint";

const FILTER_LABELS: Record<BadgeFilter, string> = {
  all: "Everyone with a ticket",
  no: "Not checked in yet",
  yes: "Already checked in",
};

/** Name badges in bulk (an A4 sheet of six to a page, with cut marks), and the switch to print one at each check-in. */
export default function BadgePrintCard({ eventId, autoPrint, onAutoPrintChange }: {
  eventId: string;
  autoPrint: boolean;
  onAutoPrintChange: (on: boolean) => void;
}) {
  const [filter, setFilter] = useState<BadgeFilter>("no");
  const [busy, setBusy] = useState<"print" | "download" | null>(null);

  const run = async (action: "print" | "download") => {
    setBusy(action);
    const path = badgePdfPath(eventId, { checkedIn: filter, layout: "sheet" });
    try {
      if (action === "print") await printBadgePdf(path);
      else await downloadBadgePdf(path, "name-badges.pdf");
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "We couldn't make the badges. Please try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <h2 className="font-semibold">Name badges</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Six badges to an A4 page, with cut lines. Each badge has the person's name, company and ticket QR code.
      </p>
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div className="grid min-w-56 gap-1.5">
          <Label htmlFor="badge-filter">Print badges for</Label>
          <Select value={filter} onValueChange={(value) => setFilter(value as BadgeFilter)}>
            <SelectTrigger id="badge-filter"><SelectValue /></SelectTrigger>
            <SelectContent>
              {(Object.keys(FILTER_LABELS) as BadgeFilter[]).map((key) => (
                <SelectItem key={key} value={key}>{FILTER_LABELS[key]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button onClick={() => void run("print")} disabled={busy !== null}>
          <Printer className="mr-2 h-4 w-4" />
          {busy === "print" ? "Preparing..." : "Print badges"}
        </Button>
        <Button variant="outline" onClick={() => void run("download")} disabled={busy !== null}>
          <Download className="mr-2 h-4 w-4" />
          {busy === "download" ? "Preparing..." : "Download PDF"}
        </Button>
      </div>
      <div className="mt-5 flex items-start justify-between gap-4 border-t border-border pt-4">
        <div>
          <Label htmlFor="badge-auto">Print a badge at each check-in</Label>
          <p className="text-xs text-muted-foreground">On this device only. Use it at a desk with a label printer (4 × 3 inch labels).</p>
        </div>
        <Switch id="badge-auto" checked={autoPrint} onCheckedChange={onAutoPrintChange} />
      </div>
    </div>
  );
}
