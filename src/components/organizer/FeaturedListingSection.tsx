import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Star } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PaymentGatewayDialog } from "@/components/payments/PaymentGatewayDialog";
import { formatDateTime, formatShortDate } from "@/lib/dateFormat";
import { formatCurrency, cn } from "@/lib/utils";
import {
  featuredListingStatus,
  refreshFeatured,
  useBuyFeatured,
  useCancelFeaturedAttempt,
  useFeaturedOverview,
  type FeaturedCheckout,
  type FeaturedListing,
  type FeaturedPack,
} from "@/hooks/organizer/useFeaturedListings";

const STATUS: Record<FeaturedListing["status"], { label: string; variant: "success" | "warning" | "outline" | "secondary" }> = {
  AWAITING_PAYMENT: { label: "Waiting for payment", variant: "warning" },
  ACTIVE: { label: "Featured now", variant: "success" },
  EXPIRED: { label: "Ended", variant: "outline" },
  REFUNDED: { label: "Refunded", variant: "secondary" },
};

/** Pay to put a live event first in the public events list, with a Featured badge, for a set number of days. */
export function FeaturedListingSection() {
  const queryClient = useQueryClient();
  const { data, isLoading, isError, refetch } = useFeaturedOverview();
  const buy = useBuyFeatured();
  const cancel = useCancelFeaturedAttempt();
  const [eventId, setEventId] = useState("");
  const [packId, setPackId] = useState<FeaturedPack["id"]>("fortnight");
  const [checkout, setCheckout] = useState<{ title: string; data: FeaturedCheckout } | null>(null);

  if (isLoading) return null;
  if (isError || !data) {
    return (
      <section className="space-y-2" aria-labelledby="featured-heading">
        <h2 id="featured-heading" className="font-semibold">Featured listing</h2>
        <p className="text-sm text-muted-foreground">Couldn't load Featured listings. <Button variant="link" className="h-auto p-0" onClick={() => refetch()}>Try again</Button></p>
      </section>
    );
  }

  const pack = data.packs.find((p) => p.id === packId) ?? data.packs[0];
  const selectedEvent = data.events.find((e) => e.id === eventId);
  const outlastsEvent = !!selectedEvent?.endDate && new Date(selectedEvent.endDate).getTime() < Date.now() + pack.days * 86_400_000;
  const open = data.listings.filter((l) => l.status === "AWAITING_PAYMENT" || l.status === "ACTIVE");
  const history = data.listings.filter((l) => l.status === "EXPIRED" || l.status === "REFUNDED").slice(0, 5);

  function start(id: string, pid: FeaturedPack["id"], title: string) {
    buy.mutate({ eventId: id, packId: pid }, {
      onSuccess: (result) => setCheckout({ title, data: result }),
      onError: (err) => {
        toast.error(err instanceof Error ? err.message : "Could not start the payment.");
        void refreshFeatured(queryClient);
      },
    });
  }

  return (
    <section className="space-y-4" aria-labelledby="featured-heading">
      <div>
        <h2 id="featured-heading" className="flex items-center gap-2 font-semibold"><Star className="h-4 w-4" aria-hidden="true" />Featured listing</h2>
        <p className="text-sm text-muted-foreground">
          Your event gets a Featured badge and shows first in the events list for the days you choose. It starts as soon as you pay, no review needed. One run at a time per event. When more than six events are featured, they take turns at the top.
        </p>
      </div>

      {data.canPay ? (
        data.events.length === 0 ? (
          <p className="text-sm text-muted-foreground">Publish an event to feature it.</p>
        ) : (
          <div className="space-y-4 rounded-lg border p-4">
            <div className="space-y-2">
              <Label htmlFor="featured-event">Event</Label>
              <Select value={eventId} onValueChange={setEventId}>
                <SelectTrigger id="featured-event"><SelectValue placeholder="Choose an event" /></SelectTrigger>
                <SelectContent>
                  {data.events.map((e) => <SelectItem key={e.id} value={e.id}>{e.title}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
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
            {outlastsEvent && (
              <p role="status" className="rounded-md bg-warning/10 px-3 py-2 text-sm text-warning-ink">
                This event ends on {formatShortDate(selectedEvent!.endDate!)}, before {pack.days} days are over. It stops being featured when it ends, so a shorter run may suit it better.
              </p>
            )}
            <Button disabled={!selectedEvent || buy.isPending} onClick={() => selectedEvent && start(selectedEvent.id, pack.id, selectedEvent.title)}>
              {buy.isPending ? "Starting..." : `Pay ${formatCurrency(pack.amount)} and feature`}
            </Button>
          </div>
        )
      ) : (
        <p className="text-sm text-muted-foreground">Only the organizer's owner can pay to feature an event.</p>
      )}

      {open.length > 0 && (
        <ul className="space-y-2">
          {open.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm">
              <div>
                <p className="font-medium">{l.eventTitle}</p>
                <p className="text-muted-foreground">
                  {l.status === "ACTIVE" && l.endsAt ? `${l.days} days, until ${formatShortDate(l.endsAt)}` : l.payBy ? `${l.days} days, ${formatCurrency(l.amount)}. Pay by ${formatDateTime(l.payBy)}` : `${l.days} days`}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant={STATUS[l.status].variant}>{STATUS[l.status].label}</Badge>
                {l.status === "AWAITING_PAYMENT" && l.canPay && (
                  <>
                    <Button size="sm" disabled={buy.isPending} onClick={() => start(l.eventId, (data.packs.find((p) => p.days === l.days)?.id ?? "week"), l.eventTitle)}>Pay now</Button>
                    <Button size="sm" variant="outline" disabled={cancel.isPending} onClick={() => cancel.mutate(l.id, { onError: (err) => toast.error(err instanceof Error ? err.message : "Could not cancel.") })}>Cancel</Button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {history.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">Past listings</summary>
          <ul className="mt-2 space-y-1">
            {history.map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-2">
                <span>{l.eventTitle} · {l.days} days</span>
                <Badge variant={STATUS[l.status].variant}>{STATUS[l.status].label}</Badge>
              </li>
            ))}
          </ul>
        </details>
      )}

      {checkout && (
        <PaymentGatewayDialog
          open
          payment={checkout.data.payment}
          order={checkout.data.order}
          onClose={() => {
            setCheckout(null);
            void refreshFeatured(queryClient);
          }}
          onSettled={async (paymentStatus) => {
            const status = await featuredListingStatus(queryClient, checkout.data.listingId);
            if (status === "ACTIVE") toast.success(`Paid. ${checkout.title} is now featured.`);
            else if (status === "EXPIRED" || status === "REFUNDED") toast.info("Your payment arrived but the Featured listing could not start, so it is being refunded in full.");
            else if (paymentStatus === "paid") toast.success("Payment received.");
          }}
        />
      )}
    </section>
  );
}
