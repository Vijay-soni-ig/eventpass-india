import { Hourglass } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useBusySale, useSaveBusySale, type BusySaleSettings } from "@/hooks/organizer/useBusySale";
import { cn } from "@/lib/utils";

const CODE_TIMES: Array<{ value: BusySaleSettings["entryCodeHours"]; label: string }> = [
  { value: null, label: "Right away" },
  { value: 24, label: "1 day before" },
  { value: 3, label: "3 hours before" },
];

/** For a sale many people want: a fair waiting line, and QR codes that can't be sold on weeks ahead. */
export function BusySaleCard({ eventId, canEdit }: { eventId: string; canEdit: boolean }) {
  const { data } = useBusySale(eventId);
  const save = useSaveBusySale(eventId);
  if (!data) return null;
  const change = (input: Partial<BusySaleSettings>, done: string) => save.mutate(input, {
    onSuccess: () => toast.success(done),
    onError: (err) => toast.error(err instanceof Error ? err.message : "We couldn't save that. Please try again."),
  });
  const { waiting, choosing, places } = data.tickets;

  return (
    <Card data-testid="busy-sale-card">
      <CardHeader><CardTitle as="h2" className="flex items-center gap-2 text-lg"><Hourglass className="h-4 w-4" aria-hidden="true" />Busy sale</CardTitle></CardHeader>
      <CardContent className="space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <Label htmlFor="ticket-line">Waiting line</Label>
            <p id="ticket-line-help" className="text-sm text-muted-foreground">
              {data.ticketLineEnabled && waiting + choosing > 0
                ? `Right now ${choosing} ${choosing === 1 ? "person is" : "people are"} choosing tickets and ${waiting} ${waiting === 1 ? "is" : "are"} waiting.`
                : `When many people come at once, ${places} choose their tickets and the others wait their turn. On a quiet day nobody notices it.`}
            </p>
          </div>
          <Switch id="ticket-line" aria-describedby="ticket-line-help" checked={data.ticketLineEnabled} disabled={!canEdit || save.isPending} onCheckedChange={(on) => change({ ticketLineEnabled: on }, on ? "The waiting line is on." : "The waiting line is off.")} />
        </div>
        <div className="space-y-2">
          <p className="text-sm font-medium">QR codes appear</p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="QR codes appear">
            {CODE_TIMES.map(({ value, label }) => (
              <Button key={label} type="button" variant="outline" disabled={!canEdit || save.isPending} aria-pressed={data.entryCodeHours === value} className={cn("h-11", data.entryCodeHours === value && "border-primary bg-primary/10 text-primary hover:bg-primary/10")} onClick={() => value !== data.entryCodeHours && change({ entryCodeHours: value }, "Saved.")}>{label}</Button>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">
            {data.entryCodeHours === null ? "Buyers get the QR code with their ticket." : "Buyers have their ticket, but no code to copy and sell on. Codes that were already sent keep working."}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
