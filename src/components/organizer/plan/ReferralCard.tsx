import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { Copy, Link2, Share2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ReferralSummary } from "@/hooks/organizer/useSubscription";
import { api } from "@/lib/apiClient";
import { inviteUrl, inviteWhatsAppUrl } from "@/lib/inviteLink";
import { siteOrigin } from "@/lib/nativeApp";
import { formatInr as inr } from "@/lib/planCatalogue";

export function ReferralCard({ organizerId, referral, canManage, onChanged }: { organizerId: string; referral: ReferralSummary; canManage: boolean; onChanged: () => void }) {
  const [code, setCode] = useState("");
  const apply = useMutation({
    mutationFn: () => api.post<{ referredBy: string }>(`/api/organizer/subscription/${organizerId}/referral`, { code }),
    onSuccess: (result) => {
      toast.success(`Referral from ${result.referredBy} added`);
      setCode("");
      onChanged();
    },
    onError: (err) => toast.error("Could not add the code", { description: err instanceof Error ? err.message : "Please try again." }),
  });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(referral.code);
      toast.success("Referral code copied");
    } catch {
      toast.error("Could not copy. Select the code and copy it instead.");
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl(referral.code, siteOrigin()));
      toast.success("Invite link copied");
    } catch {
      toast.error("Could not copy the link.");
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (code.trim() && !apply.isPending) apply.mutate();
  };

  return (
    <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Share your code. When an organizer who used it pays for their first plan, you get {inr(referral.rewardAmount)} off your next plan.
        </p>
        <div className="space-y-2">
          <Label htmlFor={`referral-code-${organizerId}`}>Your referral code</Label>
          <div className="flex max-w-sm gap-2">
            <Input id={`referral-code-${organizerId}`} value={referral.code} readOnly className="font-mono tracking-widest" onFocus={(e) => e.currentTarget.select()} />
            <Button type="button" variant="outline" size="icon" onClick={copy} aria-label="Copy referral code"><Copy className="h-4 w-4" aria-hidden="true" /></Button>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={copyLink}><Link2 className="mr-2 h-4 w-4" aria-hidden="true" />Copy invite link</Button>
            <Button asChild variant="outline" size="sm">
              <a href={inviteWhatsAppUrl(referral.code, siteOrigin())} target="_blank" rel="noreferrer">
                <Share2 className="mr-2 h-4 w-4" aria-hidden="true" />Share on WhatsApp<span className="sr-only"> (opens in a new tab)</span>
              </a>
            </Button>
          </div>
        </div>
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <div><dt className="text-muted-foreground">Organizers referred</dt><dd className="font-medium">{referral.organizersReferred}</dd></div>
          <div><dt className="text-muted-foreground">Credit available</dt><dd className="font-medium">{inr(referral.creditsAvailable)}</dd></div>
          <div><dt className="text-muted-foreground">Credit used</dt><dd className="font-medium">{inr(referral.creditsRedeemed)}</dd></div>
        </dl>
        {referral.referredBy && <p className="text-sm text-muted-foreground">You joined with a referral from {referral.referredBy}.</p>}
        {canManage && referral.canEnterCode && (
          <form onSubmit={onSubmit} className="flex max-w-sm flex-col gap-2">
            <Label htmlFor={`referral-enter-${organizerId}`}>Were you referred? Enter their code before your first paid plan.</Label>
            <div className="flex gap-2">
              <Input id={`referral-enter-${organizerId}`} value={code} onChange={(e) => setCode(e.target.value)} placeholder="ABCD2345" autoComplete="off" spellCheck={false} maxLength={32} />
              <Button type="submit" variant="outline" disabled={!code.trim() || apply.isPending}>{apply.isPending ? "Adding…" : "Add"}</Button>
            </div>
          </form>
        )}
    </div>
  );
}
