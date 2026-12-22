import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Star } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PaymentGatewayDialog } from "@/components/payments/PaymentGatewayDialog";
import { formatDateTime, formatShortDate } from "@/lib/dateFormat";
import { formatCurrency, cn } from "@/lib/utils";
import {
  featuredExhibitorStatus,
  refreshFeaturedExhibitor,
  useBuyFeaturedExhibitor,
  useCancelFeaturedExhibitorAttempt,
  useFeaturedExhibitor,
  type FeaturedExhibitorCheckout,
  type FeaturedExhibitorPack,
} from "@/hooks/exhibitor/useFeaturedExhibitor";
import type { Business } from "@/types/exhibitor";

/** Pay to be shown first, with a Featured tag, in the public exhibitor directory. Needs a verified, listed business. */
export function FeaturedExhibitorCard({ business, canManage }: { business: Business; canManage: boolean }) {
  const queryClient = useQueryClient();
  const { data } = useFeaturedExhibitor();
  const buy = useBuyFeaturedExhibitor();
  const cancel = useCancelFeaturedExhibitorAttempt();
  const [packId, setPackId] = useState<FeaturedExhibitorPack["id"]>("quarter");
  const [checkout, setCheckout] = useState<FeaturedExhibitorCheckout | null>(null);
  if (!canManage || !data) return null;

  const eligible = (business.directoryListed ?? false) && business.kycWorkflowStatus === "verified";
  const pack = data.packs.find((p) => p.id === packId) ?? data.packs[0];
  const listings = data.listings.filter((l) => l.exhibitorBusinessId === business.id);
  const active = listings.find((l) => l.status === "ACTIVE" && l.endsAt && new Date(l.endsAt).getTime() > Date.now());
  const waiting = listings.find((l) => l.status === "AWAITING_PAYMENT" && l.payBy && new Date(l.payBy).getTime() > Date.now());

  function start(id: FeaturedExhibitorPack["id"]) {
    buy.mutate({ businessId: business.id, packId: id }, {
      onSuccess: (result) => setCheckout(result),
      onError: (err) => {
        toast.error(err instanceof Error ? err.message : "Could not start the payment.");
        void refreshFeaturedExhibitor(queryClient);
      },
    });
  }

  return (
    <section className="space-y-4 rounded-lg border p-6" aria-labelledby="featured-exhibitor-heading">
      <div>
        <h2 id="featured-exhibitor-heading" className="flex items-center gap-2 font-display text-lg font-semibold"><Star className="h-4 w-4" aria-hidden="true" />Feature your business</h2>
        <p className="text-sm text-muted-foreground">Show first in the public exhibitor directory with a Featured tag. It starts as soon as you pay. When more than six exhibitors are featured, they take turns at the top.</p>
      </div>

      {active ? (
        <p className="flex items-center gap-2 text-sm"><Badge variant="success">Featured now</Badge>until {formatShortDate(active.endsAt!)}</p>
      ) : !eligible ? (
        <p className="text-sm text-muted-foreground">Turn on your directory listing above and complete verification first. Featuring a business that is not shown would waste your money.</p>
      ) : waiting ? (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Badge variant="warning">Waiting for payment</Badge>
          <span>{waiting.days} days, {formatCurrency(waiting.amount)}. Pay by {formatDateTime(waiting.payBy!)}</span>
          <Button size="sm" disabled={buy.isPending} onClick={() => start(data.packs.find((p) => p.days === waiting.days)?.id ?? "month")}>Pay now</Button>
          <Button size="sm" variant="outline" disabled={cancel.isPending} onClick={() => cancel.mutate(waiting.id)}>Cancel</Button>
        </div>
      ) : (
        <>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">How long</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {data.packs.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={p.id === packId}
                  onClick={() => setPackId(p.id)}
                  className={cn("rounded-md border p-3 text-left text-sm transition-colors duration-fast hover:bg-muted", p.id === packId && "border-primary bg-primary/5")}
                >
                  <span className="block font-medium">{p.label}</span>
                  <span className="block text-muted-foreground">{formatCurrency(p.amount)}</span>
                </button>
              ))}
            </div>
          </fieldset>
          <Button disabled={buy.isPending} onClick={() => start(pack.id)}>{buy.isPending ? "Starting..." : `Pay ${formatCurrency(pack.amount)} and feature`}</Button>
        </>
      )}

      {checkout && (
        <PaymentGatewayDialog
          open
          payment={checkout.payment}
          order={checkout.order}
          onClose={() => { setCheckout(null); void refreshFeaturedExhibitor(queryClient); }}
          onSettled={async (paymentStatus) => {
            const status = await featuredExhibitorStatus(queryClient, checkout.listingId);
            if (status === "ACTIVE") toast.success("Paid. Your business is now featured in the directory.");
            else if (status === "EXPIRED" || status === "REFUNDED") toast.info("Your payment arrived but the Featured spot could not start, so it is being refunded in full.");
            else if (paymentStatus === "paid") toast.success("Payment received.");
          }}
        />
      )}
    </section>
  );
}
