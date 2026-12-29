import { useState } from "react";
import { CheckCircle2, Gift } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useGiveOffer, type VisitorAtStall } from "@/hooks/exhibitor/useExhibitorExpoPass";

/** After a scan: the visitor's stamps, and one button per offer that can be handed over now. */
export function VisitorPassPanel({ pass, eventId, exhibitorBusinessId, ticketId, onChange }: { pass: VisitorAtStall; eventId: string; exhibitorBusinessId: string; ticketId: string; onChange: (pass: VisitorAtStall) => void }) {
  const give = useGiveOffer();
  const [error, setError] = useState("");
  const missing = pass.needed - pass.stamps;
  const hand = (offerId: string) => {
    setError("");
    give.mutate({ eventId, exhibitorBusinessId, offerId, ticketId }, {
      onSuccess: ({ expoPass }) => { if (expoPass) onChange(expoPass); },
      onError: (err) => setError(err instanceof Error ? err.message : "That didn't work. Please try again."),
    });
  };
  return (
    <section aria-label="Expo Pass" className="space-y-3 rounded-xl border border-border bg-card p-5" data-testid="visitor-pass">
      <div>
        <p className="font-medium">Expo Pass: {Math.min(pass.stamps, pass.needed)} of {pass.needed} stamps</p>
        <p className="text-sm text-muted-foreground">{!pass.unlocked ? `${missing} more ${missing === 1 ? "stamp" : "stamps"} to unlock offers. Yours is on their pass.` : pass.offers.length === 0 ? "Offers unlocked, but you have none to give." : "Offers unlocked. Hand one over, then press Give."}</p>
      </div>
      {pass.unlocked && pass.offers.length > 0 && (
        <ul className="divide-y divide-border">
          {pass.offers.map((offer) => (
            <li key={offer.id} className="flex items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="break-words font-medium">{offer.title}</p>
                {offer.details && <p className="break-words text-sm text-muted-foreground">{offer.details}</p>}
              </div>
              {offer.used
                ? <p className="flex shrink-0 items-center gap-1 text-sm font-medium text-success-ink"><CheckCircle2 className="h-4 w-4" aria-hidden="true" />Used</p>
                : <Button className="shrink-0" aria-label={`Give ${offer.title}`} disabled={give.isPending} onClick={() => hand(offer.id)}><Gift className="mr-2 h-4 w-4" aria-hidden="true" />Give</Button>}
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="text-sm text-destructive-ink">{error}</p>}
    </section>
  );
}
