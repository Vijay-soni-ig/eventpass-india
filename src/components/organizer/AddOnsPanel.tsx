import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PackagePlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PaymentGatewayDialog } from "@/components/payments/PaymentGatewayDialog";
import { api } from "@/lib/apiClient";
import type { Payment, PaymentOrder } from "@/hooks/usePayments";
import { useOrganizerAddOns, type AddOnKind, type AddOnOffer, type AddOnPurchaseRecord } from "@/hooks/organizer/useSubscription";

const inr = (amount: number) => `₹${amount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const dateLabel = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

const KIND_TEXT: Record<AddOnKind, { title: string; unit: (n: number) => string; help: string }> = {
  ATTENDEES: { title: "More attendees for one event", unit: (n) => `+${n.toLocaleString("en-IN")} attendees`, help: "Raises the attendee limit of the event you choose, for as long as that event runs." },
  STALLS: { title: "More stalls", unit: (n) => `+${n.toLocaleString("en-IN")} stalls`, help: "Raises your stall and exhibitor limits until your current plan ends." },
  SEAT: { title: "Extra team seat", unit: (n) => `+${n} team ${n === 1 ? "seat" : "seats"}`, help: "Adds a team member login until your current plan ends." },
  ANNUAL_EVENT: { title: "Extra event on Growth Annual", unit: (n) => `+${n} ${n === 1 ? "event" : "events"}`, help: "Adds an event above the 12 included in Growth Annual, until the plan ends." },
};

interface StartResponse {
  addOn: { id: string; kind: AddOnKind; packs: number; quantityAdded: number; amount: number };
  payment: Payment;
  order: PaymentOrder;
}

function describePurchase(p: AddOnPurchaseRecord) {
  const what = KIND_TEXT[p.kind].unit(p.quantityAdded);
  return p.event ? `${what} for ${p.event.title}` : what;
}

/**
 * Buy add-on packs (attendees, stalls, team seats, extra Annual event) for the
 * current plan. Prices and caps come from the server, which re-checks them
 * under a lock; limits only rise after the payment is verified.
 */
export function AddOnsPanel({ organizerId }: { organizerId: string }) {
  const queryClient = useQueryClient();
  const addOns = useOrganizerAddOns(organizerId);
  const [checkout, setCheckout] = useState<{ payment: Payment; order: PaymentOrder; label: string } | null>(null);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["organizer-add-ons", organizerId] });
    queryClient.invalidateQueries({ queryKey: ["organizer-plan-quotes", organizerId] });
    queryClient.invalidateQueries({ queryKey: ["organizer-subscription-entitlement"] });
  };

  const buy = useMutation({
    mutationFn: (body: { kind: AddOnKind; packs: number; eventId?: string }) =>
      api.post<StartResponse>(`/api/organizer/subscription/${organizerId}/add-ons`, body),
    onSuccess: (result) => setCheckout({ payment: result.payment, order: result.order, label: KIND_TEXT[result.addOn.kind].unit(result.addOn.quantityAdded) }),
    onError: (err) => toast.error("Could not start the purchase", { description: err instanceof Error ? err.message : "Please try again." }),
  });

  if (addOns.isLoading) return <p className="text-sm text-muted-foreground" role="status">Loading add-ons…</p>;
  if (addOns.isError || !addOns.data) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive">
        Add-ons could not be loaded.
        <Button variant="outline" size="sm" onClick={() => addOns.refetch()}>Try again</Button>
      </div>
    );
  }

  const { offers, events, purchases, canPurchase, maxPacksPerPurchase, planName } = addOns.data;

  return (
    <section aria-labelledby="add-ons-heading" className="space-y-4">
      <div>
        <h2 id="add-ons-heading" className="flex items-center gap-2 text-lg font-semibold"><PackagePlus className="h-5 w-5 text-primary" aria-hidden="true" />Add-ons</h2>
        <p className="text-sm text-muted-foreground">
          Need a little more than your plan gives you? Buy just that. What you pay for add-ons counts toward an upgrade bought within 14 days.
        </p>
      </div>

      {offers.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {planName ? `Your ${planName} plan has no add-ons to buy. Its limits are already as high as they go, or a bigger plan fits better.` : "Choose a plan first to see add-ons."}
        </p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {offers.map((offer) => (
            <AddOnCard
              key={offer.kind}
              offer={offer}
              events={events}
              maxPacks={maxPacksPerPurchase}
              canPurchase={canPurchase}
              pending={buy.isPending && buy.variables?.kind === offer.kind}
              busy={buy.isPending}
              onBuy={(packs, eventId) => buy.mutate({ kind: offer.kind, packs, ...(eventId ? { eventId } : {}) })}
            />
          ))}
        </div>
      )}

      {!canPurchase && offers.length > 0 && <p className="text-sm text-muted-foreground">Only the account owner can buy add-ons.</p>}
      <p className="text-xs text-muted-foreground">Prices are shown without GST; ExhibitTix is not GST-registered yet. Your limits rise only after the payment is confirmed.</p>

      {purchases.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">Your add-ons</h3>
          <ul className="divide-y rounded-md border text-sm">
            {purchases.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span>{describePurchase(p)}</span>
                <span className="flex items-center gap-2 text-muted-foreground">
                  {inr(p.amount)}
                  {p.status === "paid" && p.validUntil && <span>· until {dateLabel(p.validUntil)}</span>}
                  <Badge variant={p.status === "paid" ? "secondary" : "outline"}>{p.status === "paid" ? "Active" : p.status === "pending" ? "Awaiting payment" : "Refunded"}</Badge>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {checkout && (
        <PaymentGatewayDialog
          open
          payment={checkout.payment}
          order={checkout.order}
          onClose={() => { setCheckout(null); refresh(); }}
          onSettled={(status) => {
            if (status === "paid") toast.success(`${checkout.label} added`);
            refresh();
          }}
        />
      )}
    </section>
  );
}

function AddOnCard({ offer, events, maxPacks, canPurchase, pending, busy, onBuy }: {
  offer: AddOnOffer;
  events: { id: string; title: string; startDate: string; packsLeft: number | null }[];
  maxPacks: number;
  canPurchase: boolean;
  pending: boolean;
  busy: boolean;
  onBuy: (packs: number, eventId?: string) => void;
}) {
  const text = KIND_TEXT[offer.kind];
  const needsEvent = offer.kind === "ATTENDEES";
  const [eventId, setEventId] = useState<string>("");
  const [packsInput, setPacksInput] = useState("1");
  const selectedEvent = events.find((e) => e.id === eventId);
  const room = needsEvent ? selectedEvent?.packsLeft ?? null : offer.packsLeft;
  const maxAllowed = Math.min(maxPacks, room ?? maxPacks);
  const packs = Number.parseInt(packsInput, 10);
  const packsValid = Number.isInteger(packs) && packs >= 1 && packs <= maxAllowed;
  const soldOut = room !== null && room <= 0;
  const idBase = `add-on-${offer.kind.toLowerCase()}`;

  return (
    <Card className="flex flex-col">
      <CardHeader className="space-y-1">
        <CardTitle className="text-base">{text.title}</CardTitle>
        <CardDescription>{text.help}</CardDescription>
      </CardHeader>
      <CardContent className="flex-1 space-y-3">
        <p className="text-2xl font-semibold">
          {inr(offer.unitPrice)}
          <span className="ml-1 text-sm font-normal text-muted-foreground">{offer.packSize === 1 ? "each" : `per pack of ${text.unit(offer.packSize).replace("+", "")}`}</span>
        </p>
        {offer.maxTotal !== null && (
          <p className="text-xs text-muted-foreground">Up to {offer.maxTotal.toLocaleString("en-IN")} in total with add-ons. Above that, a bigger plan is better value.</p>
        )}
        {needsEvent && (
          events.length === 0 ? (
            <p className="text-sm text-muted-foreground">Create an upcoming event first, then add attendees to it here.</p>
          ) : (
            <div className="space-y-1">
              <Label htmlFor={`${idBase}-event`}>Event</Label>
              <Select value={eventId} onValueChange={setEventId}>
                <SelectTrigger id={`${idBase}-event`}><SelectValue placeholder="Choose an event" /></SelectTrigger>
                <SelectContent>
                  {events.map((e) => (
                    <SelectItem key={e.id} value={e.id}>{e.title} ({dateLabel(e.startDate)})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )
        )}
        {soldOut ? (
          <p className="text-sm text-muted-foreground">{needsEvent ? "This event already has the most attendee packs allowed." : "You already have the most packs allowed on this plan."}</p>
        ) : (
          <div className="space-y-1">
            <Label htmlFor={`${idBase}-packs`}>Packs</Label>
            <Input
              id={`${idBase}-packs`}
              type="number"
              inputMode="numeric"
              min={1}
              max={maxAllowed}
              value={packsInput}
              onChange={(e) => setPacksInput(e.target.value)}
              aria-describedby={`${idBase}-total`}
              className="w-24"
            />
            <p id={`${idBase}-total`} className="text-xs text-muted-foreground" aria-live="polite">
              {packsValid
                ? `${text.unit(offer.packSize * packs)} for ${inr(offer.unitPrice * packs)}`
                : `Enter 1 to ${maxAllowed}.`}
            </p>
          </div>
        )}
      </CardContent>
      <CardFooter>
        <Button
          className="w-full"
          disabled={!canPurchase || busy || soldOut || !packsValid || (needsEvent && !eventId)}
          onClick={() => onBuy(packs, needsEvent ? eventId : undefined)}
        >
          {pending ? "Starting…" : packsValid ? `Buy for ${inr(offer.unitPrice * packs)}` : "Buy"}
        </Button>
      </CardFooter>
    </Card>
  );
}
