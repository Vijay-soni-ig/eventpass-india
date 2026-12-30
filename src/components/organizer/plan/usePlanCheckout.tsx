import { useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { PaymentGatewayDialog } from "@/components/payments/PaymentGatewayDialog";
import type { AddOnKind, PlanQuote } from "@/hooks/organizer/useSubscription";
import type { Payment, PaymentOrder } from "@/hooks/usePayments";
import { api } from "@/lib/apiClient";

/** "25 stalls", "500 attendees", "1 team seat", "1 more event" */
export function addOnText(kind: AddOnKind, quantity: number): string {
  const n = quantity.toLocaleString("en-IN");
  if (kind === "ATTENDEES") return `${n} attendees`;
  if (kind === "STALLS") return `${n} ${quantity === 1 ? "stall" : "stalls"}`;
  if (kind === "SEAT") return `${n} team ${quantity === 1 ? "seat" : "seats"}`;
  return `${n} more ${quantity === 1 ? "event" : "events"}`;
}

interface Checkout { payment: Payment; order: PaymentOrder; done: string }

/**
 * Buying a plan or an add-on, wherever it is offered. The server sets the price and checks every limit again; nothing
 * changes until it has verified the payment. `paying` is true while the payment window is open, so another window can
 * step aside for it.
 */
export function usePlanCheckout(organizerId: string, onPaid?: () => void): {
  buyPlan: (code: PlanQuote["code"]) => void;
  buyAddOn: (body: { kind: AddOnKind; packs: number; eventId?: string }) => void;
  starting: boolean;
  paying: boolean;
  paymentWindow: ReactNode;
} {
  const queryClient = useQueryClient();
  const [checkout, setCheckout] = useState<Checkout | null>(null);

  const refresh = () => {
    for (const key of ["organizer-plan-quotes", "organizer-add-ons", "organizer-subscription-entitlement", "organizer-limit-offer"]) {
      void queryClient.invalidateQueries({ queryKey: [key] });
    }
  };
  const paid = (done: string) => {
    toast.success(done);
    refresh();
    onPaid?.();
  };
  const onError = (err: unknown) => toast.error("Could not start the purchase", { description: err instanceof Error ? err.message : "Please try again." });

  const plan = useMutation({
    mutationFn: (planCode: PlanQuote["code"]) =>
      api.post<{ purchase: { planName: string }; payment: Payment | null; order: PaymentOrder | null; activated: boolean }>(`/api/organizer/subscription/${organizerId}/purchase`, { planCode }),
    onSuccess: ({ purchase, payment, order, activated }) => {
      const done = `You are now on ${purchase.planName}.`;
      if (activated) paid(done);
      else if (payment && order) setCheckout({ payment, order, done });
    },
    onError,
  });
  const addOn = useMutation({
    mutationFn: (body: { kind: AddOnKind; packs: number; eventId?: string }) =>
      api.post<{ addOn: { kind: AddOnKind; quantityAdded: number }; payment: Payment; order: PaymentOrder }>(`/api/organizer/subscription/${organizerId}/add-ons`, body),
    onSuccess: ({ addOn: bought, payment, order }) => setCheckout({ payment, order, done: `${addOnText(bought.kind, bought.quantityAdded)} added.` }),
    onError,
  });

  return {
    buyPlan: plan.mutate,
    buyAddOn: addOn.mutate,
    starting: plan.isPending || addOn.isPending,
    paying: checkout !== null,
    paymentWindow: checkout && (
      <PaymentGatewayDialog
        open
        payment={checkout.payment}
        order={checkout.order}
        onClose={() => {
          setCheckout(null);
          refresh();
        }}
        onSettled={(status) => (status === "paid" ? paid(checkout.done) : refresh())}
      />
    ),
  };
}
