import { useQueryClient } from "@tanstack/react-query";
import { formatShortDate } from "@/lib/dateFormat";
import { daysToVisit, formatVisitDay } from "@/lib/eventDates";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { TicketWaitlistButton } from "@/components/events/TicketWaitlistButton";
import { ArrowLeft, Check, Clock, CreditCard, Minus, Plus, ShieldCheck, Ticket, User, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/error-state";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { PaymentGatewayDialog } from "@/components/payments/PaymentGatewayDialog";
import { DirectUpiPayment } from "@/components/payments/DirectUpiPayment";
import { isDirectCheckout, type DirectCheckout } from "@/lib/directCheckout";
import { OrderConfirmation } from "@/components/tickets/OrderConfirmation";
import type { Payment, PaymentOrder } from "@/hooks/usePayments";
import { useAuth } from "@/hooks/useAuth";
import { PromoCodeBox } from "@/components/checkout/PromoCodeBox";
import { CheckoutQuestionFields } from "@/components/checkout/CheckoutQuestionFields";
import { answersPayload, firstUnanswered, type CheckoutQuestion } from "@/lib/checkoutQuestions";
import type { PromoQuote } from "@/lib/promoQuote";
import { bestGroupTier, formatPercent, groupDiscountAmount, groupDiscountLabel, nextGroupTier, type GroupDiscountTier } from "@/lib/groupDiscount";
import { api, ApiError } from "@/lib/apiClient";
import { takeInvite } from "@/lib/expoPassInvite";
import { recallSource } from "@/lib/trafficSource";
import { usePricingQuote } from "@/hooks/usePricingQuote";
import { toast } from "sonner";
import { useSaleLine } from "@/hooks/useSaleLine";
import { mustWait } from "@/lib/saleLine";
import { WaitingLine, YourTurn } from "@/components/events/WaitingLine";
import { LoadingState } from "@/components/ui/loading-state";
import { useCountdown, formatCountdown } from "@/hooks/useCountdown";
import { ApproxPrice } from "@/components/ui/approx-price";
import ChosenSeats from "@/components/events/ChosenSeats";
import SeatPicker from "@/components/events/SeatPicker";
import { seatMapKey, useLiveSeats, usePublicSeats } from "@/hooks/usePublicSeats";
import { chooseSeat, describeChoice, dropTakenSeats, seatsByType, type MapSeat } from "@/lib/seatMap";
import { startSeatGroup, useMySeatGroups } from "@/hooks/useSeatGroups";
import { basketFromParam, clampBasket, initialBasket, maxPerOrderNow, type Basket } from "@/lib/ticketOrderLines";

type TicketType = {
  id: string;
  eventTicketTypeId?: string | null;
  name: string;
  description: string | null;
  price: string | number;
  currency: string;
  capacity: number;
  maxPerOrder: number;
  maxPerAttendee: number | null;
  /** Areas of the event the ticket works in; empty or missing means everywhere. */
  accessZones?: string[];
  /** Exhibitions: good for every day, so no day is chosen. */
  allDays?: boolean;
  /** Sold by choosing seats on the seat map instead of a quantity. */
  seated?: boolean;
  /** The server says most of this ticket is gone, so the card shows Filling fast. */
  lowStock?: boolean;
  remaining: number;
  soldOut: boolean;
};
type TicketResponse = {
  event: {
    id: string;
    title: string;
    startDate: string | null;
    endDate: string | null;
    timezone: string;
    venue: string | null;
    city: string | null;
    coverImageUrl: string | null;
    /** Hours before the start after which refunds can no longer be requested; absent = no automatic cutoff. */
    refundCutoffHours?: number | null;
  };
  ticketTypes: TicketType[];
  /** Extra questions the organizer asks every buyer. */
  checkoutQuestions?: CheckoutQuestion[];
  /** Automatic "N or more tickets, X% off" discounts. */
  groupDiscounts?: GroupDiscountTier[];
  legacyExhibitionId?: string | null;
  linkedEventCheckoutEnabled?: boolean;
  /** True once the event is over: the server sells no tickets and returns an empty list. */
  ended?: boolean;
  /** How a buyer can pay this organizer: their gateway, and/or straight to the organizer's UPI. */
  paymentOptions?: { gateway: boolean; direct: boolean };
  /** False while the organizer has no way to be paid: paid ticket types are shown but can't be chosen. Free ones still can. */
  paidTicketsOnSale?: boolean;
  /** Buyers go through the waiting line first. */
  ticketLine?: boolean;
};

/** The ticket types a visitor can put in the basket right now: paid ones only once the organizer can be paid. */
function buyableTypes<T extends { price: number | string }>(response: { ticketTypes: T[]; paidTicketsOnSale?: boolean }): T[] {
  return response.paidTicketsOnSale === false ? response.ticketTypes.filter((type) => Number(type.price) === 0) : response.ticketTypes;
}
type CheckoutStep = "select" | "details" | "payment" | "confirmed";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export default function EventTicketCheckout() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const searchParams = new URLSearchParams(window.location.search);
  const requestedTicketId = searchParams.get("ticket")?.trim() || "";
  const requestedVisitDate = searchParams.get("visitDate")?.trim() || "";
  const requestedQuantityValue = Number(searchParams.get("quantity"));
  const requestedQuantity = Number.isSafeInteger(requestedQuantityValue) && requestedQuantityValue > 0 ? requestedQuantityValue : 1;
  const requestedBasketParam = searchParams.get("tickets");
  // The link of a booking with friends; the server ignores one that is over.
  const group = searchParams.get("group")?.trim() || undefined;
  const registrationId = searchParams.get("registration")?.trim() || undefined;
  const ticketsUrl = `/api/public/events/${id}/tickets${group ? `?group=${encodeURIComponent(group)}` : ""}`;
  const [data, setData] = useState<TicketResponse | null>(null);
  const [legacyExhibitionId, setLegacyExhibitionId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [step, setStep] = useState<CheckoutStep>("select");
  // How many of each ticket type are in the order, by ticket type id.
  const [quantities, setQuantities] = useState<Basket>({});
  // The chosen seats, of any seated ticket type; how many tickets of such a type are bought follows from them.
  const [chosenSeats, setChosenSeats] = useState<string[]>([]);
  // Chosen seats that another buyer took before this one could pay; `count` is how many were chosen then.
  const [lostSeats, setLostSeats] = useState<{ text: string; count: number; seats: MapSeat[]; promo: boolean } | null>(null);
  // Seats named in the link, chosen as soon as the map says they are free.
  const [linkedSeats, setLinkedSeats] = useState(() => (searchParams.get("seats") ?? "").split(",").map((seatId) => seatId.trim()).filter(Boolean));
  const [visitDate, setVisitDate] = useState(requestedVisitDate);
  const [attendee, setAttendee] = useState({ name: user?.fullName ?? "", email: user?.email ?? "", phone: user?.phone ?? "" });
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [activeReservationId, setActiveReservationId] = useState<string | null>(null);
  const [holdExpiresAt, setHoldExpiresAt] = useState<string | null>(null);
  const holdRemaining = useCountdown(holdExpiresAt);
  const holdEnded = holdRemaining !== null && holdRemaining <= 0;
  const [cancellingReservation, setCancellingReservation] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [gateway, setGateway] = useState<{ payment: Payment; order: PaymentOrder } | null>(null);
  const [directCheckout, setDirectCheckout] = useState<DirectCheckout | null>(null);
  const [chosenMethod, setChosenMethod] = useState<"gateway" | "direct" | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  // Stays on the page after a payment that didn't go through: a message that vanishes leaves people unsure if they paid.
  const [paymentFailed, setPaymentFailed] = useState(false);
  // Each step starts at its top, also when the button that led there was far down a phone screen.
  const shownStep = useRef(step);
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    window.scrollTo({ top: 0 });
  }, [step]);
  const [confirmedOrderId, setConfirmedOrderId] = useState("");
  const reservationKey = useRef(crypto.randomUUID());
  // Only while choosing: from the order on, the tickets are held. Friends pay for seats that are kept for them already.
  const { line, loading: lineLoading, waited, lookAgain, joinAgain } = useSaleLine("tickets", id, Boolean(data?.ticketLine) && !data?.ended && !group && (step === "select" || step === "details") && !submitting && !activeReservationId);
  const lineState = line?.state;
  const orderKey = useRef(crypto.randomUUID());

  // Stays true: while an order is sent there is no line, and loading the tickets again would empty the basket.
  const turnRef = useRef(false);
  if (waited && lineState === "in") turnRef.current = true;
  const turnCame = turnRef.current;

  // A friend's Expo Pass link counts from here, before the first ticket. Nothing to show when it doesn't.
  useEffect(() => {
    const code = id && user ? takeInvite(id) : null;
    if (code) void api.post(`/api/expo-pass/${id}/invite`, { code }).catch(() => undefined);
  }, [id, user]);

  useEffect(() => {
    if (!id) return;
    api.get<TicketResponse>(ticketsUrl)
      .then((response) => {
        setData(response);
        setLegacyExhibitionId(response.legacyExhibitionId ?? null);
        // A seated ticket type is only added by choosing seats. Beside seats, nothing else is chosen for the visitor.
        const plain = buyableTypes(response).filter((type) => !type.seated);
        const nothingAsked = !requestedTicketId && !requestedBasketParam;
        setQuantities(nothingAsked && response.ticketTypes.some((type) => type.seated) ? {} : initialBasket(plain, {
          // A registered attendee's purchase is one ticket.
          basket: registrationId ? {} : basketFromParam(requestedBasketParam),
          ticketId: requestedTicketId,
          quantity: registrationId ? 1 : requestedQuantity,
        }));
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Unable to load ticket types."))
      .finally(() => setLoading(false));
    // Asked again when their turn comes, because the sale may have opened while they waited.
  }, [id, ticketsUrl, requestedTicketId, requestedQuantity, requestedBasketParam, registrationId, turnCame]);

  useEffect(() => {
    if (user) {
      setAttendee((current) => ({
        name: current.name || user.fullName || "",
        email: current.email || user.email || "",
        phone: current.phone || user.phone || "",
      }));
    }
  }, [user]);

  const seatedTypes = data?.ticketTypes.filter((ticket) => ticket.seated) ?? [];
  const seatMap = usePublicSeats(seatedTypes.length > 0 ? data?.event.id : undefined, group);
  // From the moment an order is made its seats are held for this buyer, and look taken to everyone.
  const choosing = (step === "select" || step === "details") && !submitting && !activeReservationId;
  useLiveSeats(data?.event.id, choosing && seatedTypes.length > 0, group);
  // Seats this visitor keeps for friends already, so they find the link again.
  const myGroups = useMySeatGroups(Boolean(user) && !group && seatedTypes.length > 0);
  const myGroup = myGroups.data?.find((one) => one.eventId === data?.event.id);
  const [startingGroup, setStartingGroup] = useState(false);
  const seatChoices = useMemo(() => seatsByType(seatMap.data?.seats ?? [], chosenSeats), [seatMap.data?.seats, chosenSeats]);
  const order: Basket = { ...quantities, ...Object.fromEntries(Object.entries(seatChoices).map(([typeId, seatIds]) => [typeId, seatIds.length])) };
  const basketLines = (data?.ticketTypes ?? [])
    .filter((ticket) => (order[ticket.id] ?? 0) > 0)
    .map((ticket) => ({ ticket, quantity: order[ticket.id] }));
  const totalQuantity = basketLines.reduce((sum, line) => sum + line.quantity, 0);
  // A registered attendee's purchase is one ticket of one type.
  const maxFor = (ticket: TicketType) => (registrationId ? 1 : maxPerOrderNow(ticket));
  const setTypeQuantity = (ticket: TicketType, next: number) => {
    setQuantities((current) => ({ ...current, [ticket.id]: Math.max(0, Math.min(next, maxFor(ticket))) }));
  };
  const chooseSeats = (seatIds: string[]) => {
    setChosenSeats(seatIds);
    setLostSeats(null);
    // A registered attendee buys one ticket, so choosing a seat replaces any other choice.
    if (registrationId && seatIds.length > 0) setQuantities({});
  };
  // Tapping a ticket type adds it to the order; the − button takes it out again.
  const chooseTicket = (ticket: TicketType) => {
    if (registrationId) { setQuantities({ [ticket.id]: 1 }); setChosenSeats([]); }
    else if ((quantities[ticket.id] ?? 0) === 0) setTypeQuantity(ticket, 1);
  };
  const linkedCheckoutEnabled = Boolean(legacyExhibitionId && data?.linkedEventCheckoutEnabled);
  // An exhibition's tickets are only sold here once they are all linked to this event's catalog. If they are not (or
  // checkout was switched off), say so instead of sending the visitor to a second booking screen.
  const checkoutUnavailable = Boolean(legacyExhibitionId && !data?.linkedEventCheckoutEnabled);
  const startDate = data?.event.startDate?.slice(0, 10);
  const endDate = data?.event.endDate?.slice(0, 10);
  // A short event offers its days as buttons; a long one, or one without dates, a date field.
  const visitDays = daysToVisit(startDate, endDate);
  const onlyDay = linkedCheckoutEnabled && visitDays.length === 1 ? visitDays[0] : null;
  useEffect(() => { if (onlyDay) setVisitDate(onlyDay); }, [onlyDay]);
  // Only a one-day ticket needs a day. Before anything is chosen, the question shows unless every ticket is for all days.
  const asksDay = linkedCheckoutEnabled && (basketLines.length > 0 ? basketLines.map((line) => line.ticket) : data?.ticketTypes ?? []).some((ticket) => !ticket.allDays);
  const showsDays = linkedCheckoutEnabled && visitDays.length !== 1 && startDate !== endDate;
  const visitDateValid = !asksDay || Boolean(
    visitDate && (!startDate || visitDate >= startDate) && (!endDate || visitDate <= endDate)
  );
  const subtotal = basketLines.reduce((sum, line) => sum + Number(line.ticket.price) * line.quantity, 0);
  // A registered attendee buys one ticket, so no group discount applies.
  const groupTiers = registrationId ? [] : (data?.groupDiscounts ?? []);
  const groupTier = bestGroupTier(groupTiers, totalQuantity);
  const nextTier = nextGroupTier(groupTiers, totalQuantity);
  const groupDiscount = groupDiscountAmount(groupTier, subtotal);
  // Declared before the quote so the group discount is left out while a promo code prices the order.
  const [appliedPromo, setAppliedPromo] = useState<PromoQuote | null>(null);
  const promoActive = Boolean(appliedPromo?.promoCode);
  const pricingQuery = usePricingQuote(subtotal, { eventId: data?.event.id, kind: "ticket", discountAmount: promoActive ? 0 : groupDiscount });
  const pricingBreakdown = pricingQuery.data;
  const pricingRequired = !legacyExhibitionId || linkedCheckoutEnabled;
  const pricingReady = !pricingRequired || (Boolean(pricingBreakdown) && !pricingQuery.isFetching && !pricingQuery.isError);
  const gatewayAvailable = data?.paymentOptions?.gateway ?? true;
  const directAvailable = data?.paymentOptions?.direct ?? false;
  // Without a choice, use the gateway when the organizer has one, otherwise their UPI.
  const paymentMethod: "gateway" | "direct" = chosenMethod ?? (gatewayAvailable || !directAvailable ? "gateway" : "direct");
  const payingDirect = paymentMethod === "direct";
  // Money paid straight to the organizer carries no gateway processing fee.
  const directFeeSaving = payingDirect && pricingBreakdown?.processingFeePaidBy === "buyer" ? pricingBreakdown.gatewayFeeAmount : 0;
  const checkoutTicketTypeId = (ticket: TicketType) => (linkedCheckoutEnabled ? ticket.eventTicketTypeId : ticket.id);
  // A promo code is priced by the server for the current basket and payment method; it replaces the generic quote.
  const total = promoActive ? appliedPromo!.totalAmount : (pricingBreakdown?.totalAmount ?? subtotal) - directFeeSaving;
  const holdMinutes = payingDirect ? 15 : 10;
  // A registered attendee already gave their details when registering; the questions are for ticket buyers.
  const questions = registrationId ? [] : (data?.checkoutQuestions ?? []);
  const unanswered = firstUnanswered(questions, answers);
  const emailInvalid = attendee.email.trim().length > 0 && !EMAIL_PATTERN.test(attendee.email.trim());
  const attendeePaysPlatformFee = pricingBreakdown?.feePaidBy === "attendee" || pricingBreakdown?.feePaidBy === "split";
  const refreshTickets = async () => {
    if (!id) return;
    const response = await api.get<TicketResponse>(ticketsUrl);
    setData(response);
    setQuantities((current) => clampBasket(current, buyableTypes(response)));
  };

  // Every fresh map is checked against the chosen seats, so a buyer hears within seconds that one is gone. A hold of their
  // own that has just ended can still show for a moment, which is what `ownHoldUntil` waits for.
  const ownHoldUntil = useRef(0);
  const heldByMe = () => { ownHoldUntil.current = Date.now() + 3000; };
  const { data: seatData, dataUpdatedAt: seatsUpdatedAt } = seatMap;
  useEffect(() => {
    if (!choosing || !seatData || seatsUpdatedAt < ownHoldUntil.current) return;
    const { kept, lost } = dropTakenSeats(seatData.seats, chosenSeats);
    if (kept.length === chosenSeats.length) return;
    const names = describeChoice(lost, lost.map((seat) => seat.id));
    const text = lost.length === 1 ? `Seat ${names} was just taken by someone else.` : lost.length > 1 ? `Seats ${names} were just taken by someone else.` : "A seat you chose is no longer on sale.";
    setChosenSeats(kept);
    setLostSeats({ text, count: chosenSeats.length, seats: lost, promo: appliedPromo !== null });
    // The order is another one now, so its code has to be checked again.
    setAppliedPromo(null);
    if (kept.length === 0 && Object.values(quantities).every((count) => count === 0)) setStep("select");
    toast.error(text, { id: "seats-lost" });
  }, [appliedPromo, choosing, chosenSeats, quantities, seatData, seatsUpdatedAt]);

  useEffect(() => {
    if (linkedSeats.length === 0 || !seatData || !data) return;
    setLinkedSeats([]);
    const onSale = new Map(buyableTypes(data).filter((type) => type.seated && !type.soldOut).map((type) => [type.id, type]));
    const wanted = seatData.seats.filter((seat) => linkedSeats.includes(seat.id) && !seat.companionOf && onSale.has(seat.ticketTypeId));
    const rules = {
      single: Boolean(registrationId),
      maxOf: (typeId: string) => { const type = onSale.get(typeId); return type ? (registrationId ? 1 : maxPerOrderNow(type)) : 0; },
      typeName: (typeId: string) => onSale.get(typeId)?.name ?? "",
    };
    const chosen = wanted.reduce<string[]>((ids, seat) => chooseSeat(seatData.seats, ids, seat.id, rules).selected, []);
    if (chosen.length > 0) { setChosenSeats(chosen); if (registrationId) setQuantities({}); }
    const gone = wanted.filter((seat) => seat.state !== "available");
    if (gone.length > 0) setLostSeats({ text: `${describeChoice(gone, gone.map((seat) => seat.id))} ${gone.length === 1 ? "has" : "have"} just been taken by someone else.`, count: linkedSeats.length, seats: gone, promo: false });
  }, [data, linkedSeats, registrationId, seatData]);

  const bookWithFriends = async () => {
    if (!data || startingGroup) return;
    setStartingGroup(true);
    try {
      const { token } = await startSeatGroup(data.event.id, chosenSeats);
      void queryClient.invalidateQueries({ queryKey: ["seat-groups"] });
      navigate(`/together/${token}`);
    } catch (err) {
      const open = err instanceof ApiError && err.details?.code === "GROUP_OPEN" ? String((err.details as { token?: string }).token ?? "") : "";
      toast.error(err instanceof ApiError ? err.message : "We couldn't keep these seats. Please try again.", open ? { action: { label: "Open it", onClick: () => navigate(`/together/${open}`) } } : undefined);
      void queryClient.invalidateQueries({ queryKey: seatMapKey(data.event.id) });
      void lookAgain();
      setStartingGroup(false);
    }
  };

  const beginCheckout = () => {
    if (basketLines.length === 0 || checkoutUnavailable) return;
    setLostSeats(null);
    if (!pricingReady) {
      toast.error("Pricing is unavailable", { description: "Wait for the current fee and tax quote, then retry." });
      return;
    }

    setStep("details");
  };

  const createReservationAndOrder = async () => {
    if (!id || basketLines.length === 0) return;
    if (!pricingReady) {
      toast.error("Pricing is unavailable", { description: "Refresh the current fee and tax quote before continuing." });
      return;
    }
    // The route only renders for a signed-in user (LoginRequired); this guards the type.
    if (!user) return;
    if (basketLines.some((line) => !checkoutTicketTypeId(line.ticket))) {
      toast.error("Ticket mapping unavailable", { description: "This Exhibition ticket is not linked to the Event checkout catalog." });
      return;
    }
    if (!visitDateValid) {
      toast.error("Choose a valid visit date", { description: "Select a date within the Exhibition schedule." });
      return;
    }
    setSubmitting(true);
    setPaymentFailed(false);
    try {
      type CreatedOrder = { order: { id: string; status: string }; payment: Payment; checkout: PaymentOrder | null };
      let created: CreatedOrder;
      if (registrationId) {
        // A registered attendee's ticket is linked to their registration through the two-step reservation flow.
        const reservation = activeReservationId
          ? { reservation: { id: activeReservationId } }
          : await api.post<{ reservation: { id: string; expiresAt: string }; expiresInSeconds: number }>(
              "/api/event-ticket-reservations",
              { eventTicketTypeId: checkoutTicketTypeId(basketLines[0].ticket), attendeeName: attendee.name, attendeeEmail: attendee.email, attendeePhone: attendee.phone || undefined, quantity: 1, ...(basketLines[0].ticket.seated ? { seatIds: seatChoices[basketLines[0].ticket.id] ?? [] } : {}), ...(asksDay ? { visitDate } : {}), registrationId },
              { "Idempotency-Key": reservationKey.current },
            );
        if (!activeReservationId) setActiveReservationId(reservation.reservation.id);
        if ("expiresAt" in reservation.reservation) setHoldExpiresAt(reservation.reservation.expiresAt);
        created = await api.post<CreatedOrder>(
          "/api/event-ticket-orders",
          { reservationId: reservation.reservation.id, ...(promoActive ? { promoCode: appliedPromo!.promoCode } : {}) },
          { "Idempotency-Key": orderKey.current },
        );
      } else {
        // Every ticket type in the basket is held together and paid with one payment.
        const checkout = await api.post<CreatedOrder & { expiresAt: string }>(
          "/api/event-ticket-orders/checkout",
          {
            lines: basketLines.map((line) => ({ eventTicketTypeId: checkoutTicketTypeId(line.ticket), quantity: line.quantity, ...(line.ticket.seated ? { seatIds: seatChoices[line.ticket.id] ?? [] } : {}) })),
            attendeeName: attendee.name,
            attendeeEmail: attendee.email,
            attendeePhone: attendee.phone || undefined,
            ...(questions.length > 0 ? { answers: answersPayload(questions, answers) } : {}),
            ...(asksDay ? { visitDate } : {}),
            ...(payingDirect ? { paymentMethod: "direct" } : {}),
            ...(promoActive ? { promoCode: appliedPromo!.promoCode } : {}),
            ...(group ? { groupToken: group } : {}),
            ...(recallSource() ?? {}),
          },
          { "Idempotency-Key": orderKey.current },
        );
        setHoldExpiresAt(checkout.expiresAt);
        created = checkout;
      }
      setActiveReservationId(null);
      setConfirmedOrderId(created.order.id);
      if (created.payment.status === "paid") {
        { setHoldExpiresAt(null); setStep("confirmed"); }
      } else if (isDirectCheckout(created.checkout)) {
        setDirectCheckout(created.checkout);
        setStep("payment");
      } else if (
        created.checkout &&
        (created.payment.status === "created" || created.payment.status === "pending")
      ) {
        setGateway({ payment: created.payment, order: created.checkout });
        setDialogOpen(true);
        setStep("payment");
      } else {
        throw new ApiError(
          409,
          "Payment checkout is not available for this order. Start a new reservation to try again.",
          { code: "EVENT_TICKET_ORDER_NOT_RETRYABLE" },
        );
      }
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Checkout could not be started.";
      heldByMe();
      if (
        err instanceof ApiError &&
        (err.details?.code === "EVENT_TICKET_CHECKOUT_INITIALIZATION_FAILED" ||
          err.details?.code === "EVENT_TICKET_ORDER_NOT_RETRYABLE")
      ) {
        // The server has terminally failed this order and released its hold.
        // A new attempt must use a fresh reservation and idempotency keys.
        setActiveReservationId(null);
        reservationKey.current = crypto.randomUUID();
        orderKey.current = crypto.randomUUID();
      }
      if (err instanceof ApiError && err.details?.code === "LINE_TURN") {
        orderKey.current = crypto.randomUUID();
        await lookAgain();
        return;
      }
      if (err instanceof ApiError && err.details?.code === "SOLD_OUT") {
        // Nothing was held. Go back to the ticket list, lowered to what is left, so the visitor can adjust that type.
        orderKey.current = crypto.randomUUID();
        setStep("select");
        toast.error("Not enough tickets", { description: message });
        await refreshTickets().catch(() => undefined);
        return;
      }
      if (err instanceof ApiError && (err.details?.code === "SEAT_TAKEN" || err.details?.code === "SEATS_REQUIRED")) {
        // Nothing was held. Show the fresh map: the seats still free stay chosen, and the visitor picks another for the rest.
        orderKey.current = crypto.randomUUID();
        ownHoldUntil.current = 0;
        setStep("select");
        toast.error("Please choose your seats again", { id: "seats-lost", description: message });
        await queryClient.invalidateQueries({ queryKey: seatMapKey(data?.event.id ?? "") });
        await refreshTickets().catch(() => undefined);
        return;
      }
      toast.error("Checkout failed", { description: message });
      await refreshTickets().catch(() => undefined);
    } finally {
      setSubmitting(false);
    }
  };

  const handleBackToSelection = async () => {
    if (submitting || cancellingReservation) return;
    // The basket may change next, so a promo quote made for this one no longer holds.
    setAppliedPromo(null);
    if (activeReservationId) {
      setCancellingReservation(true);
      try {
        await api.post(`/api/event-ticket-reservations/${activeReservationId}/cancel`, {});
        heldByMe();
      } catch (err) {
        toast.error("Reservation could not be released", {
          description: err instanceof ApiError ? err.message : "Retry the current checkout before changing ticket details.",
        });
        return;
      } finally {
        setCancellingReservation(false);
      }
    }
    if (step === "payment") heldByMe();
    setHoldExpiresAt(null);
    setActiveReservationId(null);
    setDirectCheckout(null);
    reservationKey.current = crypto.randomUUID();
    orderKey.current = crypto.randomUUID();
    setStep("select");
  };

  const handleSettled = (status: Payment["status"]) => {
    setDialogOpen(false);
    if (status === "paid") { setHoldExpiresAt(null); setStep("confirmed"); }
    else {
      heldByMe();
      setHoldExpiresAt(null);
      setActiveReservationId(null);
      setStep("details");
      setGateway(null);
      reservationKey.current = crypto.randomUUID();
      orderKey.current = crypto.randomUUID();
      setPaymentFailed(true);
      refreshTickets().catch(() => undefined);
    }
  };

  const STEP_LABELS = ["Tickets", "Details", "Payment", "Done"] as const;
  const stepIndex = ["select", "details", "payment", "confirmed"].indexOf(step);
  // On phones the order summary sits below the form, so the total is repeated above the button.
  const mobileTotal = pricingReady && basketLines.length > 0 ? (
    <p className="flex items-center justify-between rounded-lg bg-muted/50 px-4 py-2.5 text-sm lg:hidden" aria-live="polite">
      <span className="text-muted-foreground">Total{totalQuantity > 1 ? ` for ${totalQuantity} tickets` : ""}</span>
      <span className="font-semibold">{total <= 0 ? "Free" : `₹${total.toLocaleString("en-IN")}`}</span>
    </p>
  ) : null;

  if (loading) return <div className="min-h-screen"><Header/><main className="container mx-auto px-4 min-h-[calc(100dvh-10rem)] flex flex-col justify-center space-y-5"><Skeleton className="h-10 w-2/3"/><Skeleton className="h-72 w-full"/><Skeleton className="h-40 w-full"/></main><Footer/></div>;
  if (error || !data) return <div className="min-h-screen"><Header/><main className="container mx-auto py-20"><ErrorState centered title="Tickets unavailable" description={error || "This event is no longer available."} onRetry={() => window.location.reload()}/></main><Footer/></div>;
  if (data.ended) return <div className="min-h-screen"><Header/><main className="container mx-auto py-20 px-4 text-center"><Ticket className="mx-auto h-12 w-12 text-muted-foreground mb-4"/><h1 className="text-2xl font-semibold">This event has ended</h1><p className="text-muted-foreground mt-2">Tickets for {data.event.title} are no longer on sale.</p><div className="mt-6 flex flex-wrap justify-center gap-3"><Button asChild variant="outline"><Link to={`/event/${data.event.id}`}>View event details</Link></Button><Button asChild><Link to="/events">Browse upcoming events</Link></Button></div></main><Footer/></div>;
  if (lineLoading) return <div className="min-h-screen"><Header/><main className="container mx-auto flex min-h-[calc(100dvh-10rem)] items-center justify-center px-4"><LoadingState label="Looking for your place in the line..." /></main><Footer/></div>;
  if (mustWait(line)) return <div className="min-h-screen bg-muted/30"><Header/><main className="container mx-auto max-w-xl px-4 py-8"><Link to={`/event/${data.event.id}`} className="mb-2 inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4"/>Back to event</Link><Card><CardHeader className="text-center"><CardTitle as="h1" className="text-lg">{data.event.title}</CardTitle></CardHeader><CardContent><WaitingLine line={line} what="tickets" timezone={data.event.timezone} onJoinAgain={joinAgain} /></CardContent></Card></main><Footer/></div>;
  if (data.ticketTypes.length === 0) return <div className="min-h-screen"><Header/><main className="container mx-auto py-20 px-4 text-center"><Ticket className="mx-auto h-12 w-12 text-muted-foreground mb-4"/><h1 className="text-2xl font-semibold">Tickets are not on sale</h1><p className="text-muted-foreground mt-2">There are no active ticket types available for this event.</p><Button asChild className="mt-6"><Link to={`/event/${data.event.id}`}>Back to event</Link></Button></main><Footer/></div>;

  return <div className="min-h-screen bg-muted/30"><Header/>
    <main className={`container mx-auto px-4 pt-4 md:pt-8 ${step === "select" && basketLines.length > 0 ? "pb-28 lg:pb-8" : "pb-8"}`}>
      <Link to={`/event/${data.event.id}`} className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground mb-2 md:mb-6"><ArrowLeft className="h-4 w-4"/>Back to event</Link>
      <div className="grid lg:grid-cols-3 gap-8">
        <div className="min-w-0 lg:col-span-2 space-y-6">
          <nav aria-label="Checkout progress">
            {step !== "confirmed" && <p className="mb-2 text-sm text-muted-foreground sm:hidden" aria-hidden="true">Step {stepIndex + 1} of 4 · <span className="font-medium text-foreground">{STEP_LABELS[stepIndex]}</span></p>}
            <ol className="flex items-center gap-2 text-sm">
              {([["select", "Tickets"], ["details", "Details"], ["payment", "Payment"], ["confirmed", "Done"]] as const).map(([key, label], i, all) => {
                const current = all.findIndex(([k]) => k === step);
                const done = i < current || step === "confirmed";
                const active = i === current && step !== "confirmed";
                return (
                  <li key={key} className="flex flex-1 items-center gap-2" aria-current={active ? "step" : undefined}>
                    <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold transition-colors duration-base ease-standard ${done ? "bg-primary text-on-brand" : active ? "border-2 border-primary text-primary" : "border border-border text-muted-foreground"}`}>
                      {done ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : i + 1}
                    </span>
                    <span className={`hidden sm:inline ${active ? "font-medium text-foreground" : "text-muted-foreground"}`}>{label}<span className="sr-only">{done ? " (completed)" : active ? " (current step)" : ""}</span></span>
                    {i < all.length - 1 && <span className={`h-px flex-1 ${done ? "bg-primary" : "bg-border"}`} aria-hidden="true" />}
                  </li>
                );
              })}
            </ol>
          </nav>
          {(step === "select" || step === "details") && <YourTurn line={line} waited={waited} what="tickets" />}
          <Card>
            <CardHeader>
              <CardTitle as="h1" className="text-2xl">{step === "details" ? "Your details" : step === "payment" ? "Payment" : "Get your tickets"}</CardTitle>
              <p className="text-sm text-muted-foreground">{data.event.title}</p>
              {data.event.refundCutoffHours !== null && data.event.refundCutoffHours !== undefined && <p className="text-xs text-muted-foreground">{data.event.refundCutoffHours === 0 ? "Refund requests are accepted until the event starts." : `Refund requests close ${data.event.refundCutoffHours} hour${data.event.refundCutoffHours === 1 ? "" : "s"} before the event starts.`}</p>}
            </CardHeader>
            <CardContent className="space-y-5">
              {step === "select" && <>
                <div className="space-y-3">
                  {(group || myGroup) && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
                      <p className="flex items-start gap-2"><Users className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />{group ? "You're taking a seat your friends keep for you." : "You keep seats for friends at this event."}</p>
                      <Button asChild size="sm" variant="outline"><Link to={`/together/${group ?? myGroup!.token}`}>{group ? "See your friends' seats" : "Open your booking with friends"}</Link></Button>
                    </div>
                  )}
                  {seatedTypes.length > 0 && (
                    <SeatPicker
                      group={group}
                      friends={group || myGroup || registrationId ? undefined : { onStart: () => void bookWithFriends(), busy: startingGroup, note: groupTiers.length > 0 ? "A group discount counts only when one person pays for all." : undefined }}
                      eventId={data.event.id} selected={chosenSeats} single={Boolean(registrationId)} lost={lostSeats} returnTo={`/event/${id}/tickets`} onChange={chooseSeats}
                      tickets={seatedTypes.map((ticket) => ({ ...ticket, max: maxFor(ticket), onSale: data.paidTicketsOnSale !== false || Number(ticket.price) === 0 }))}
                    />
                  )}
                  {data.ticketTypes.filter((ticket) => !ticket.seated).map((ticket) => {
                    const count = quantities[ticket.id] ?? 0;
                    const max = maxFor(ticket);
                    // A paid type the organizer can't be paid for yet: shown, but nothing to choose or count.
                    const notOnSale = data.paidTicketsOnSale === false && Number(ticket.price) > 0;
                    const unavailable = ticket.soldOut || notOnSale;
                    return <div key={ticket.id} className={`rounded-xl border transition ${count > 0 ? "border-primary ring-2 ring-primary/20" : unavailable ? "" : "hover:border-primary/50"} `}>
                      <button type="button" disabled={unavailable} onClick={() => chooseTicket(ticket)} className={`w-full rounded-xl p-4 text-left ${unavailable ? "cursor-not-allowed opacity-60" : ""}`}>
                        <div className="flex items-start justify-between gap-4">
                          <div><p id={`ticket-name-${ticket.id}`} className="font-semibold">{ticket.name}</p>{showsDays && <p className="mt-1 text-sm text-muted-foreground">{ticket.allDays ? "All days, one entry each day" : "One day of your choice"}</p>}{ticket.description && <p className="text-sm text-muted-foreground mt-1">{ticket.description}</p>}{ticket.accessZones && ticket.accessZones.length > 0 && <p className="text-sm text-muted-foreground mt-1">Works in: {ticket.accessZones.join(", ")}</p>}<p className="text-xs text-muted-foreground mt-2">{notOnSale ? "Paid tickets aren't on sale yet" : ticket.soldOut ? "Sold out" : `${ticket.remaining} available`}{ticket.lowStock && !unavailable && <span className="ml-2 rounded-full bg-warning/15 px-2 py-0.5 font-medium text-warning-ink">Filling fast</span>}</p></div>
                          <div className="shrink-0 text-right">
                            <p className="text-lg font-bold whitespace-nowrap">{ticket.price === 0 || Number(ticket.price) === 0 ? "Free" : `₹${Number(ticket.price).toLocaleString("en-IN")}`}<ApproxPrice inr={Number(ticket.price)} /></p>
                            {/* The whole card is the button; this shows that it is one. */}
                            {count === 0 && !unavailable && <span aria-hidden="true" className="mt-2 inline-flex h-9 items-center gap-1.5 rounded-lg border border-primary px-3 text-sm font-medium text-primary"><Plus className="h-4 w-4" />Add</span>}
                          </div>
                        </div>
                        <span className="sr-only">{unavailable ? "" : count > 0 ? `, ${count} in your order` : ", add to your order"}</span>
                      </button>
                      {ticket.soldOut && !notOnSale && <TicketWaitlistButton ticketTypeId={ticket.id} returnTo={`/event/${id}/tickets`} />}
                      {count > 0 && !notOnSale && !registrationId && <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3">
                        <span className="text-xs text-muted-foreground">Maximum {max} per order</span>
                        <div className="flex items-center gap-3">
                          {/* The ticket type is in the description, not the name, so "the button named Adult" stays the card itself. */}
                          <Button variant="outline" size="icon" aria-label="Fewer tickets" aria-describedby={`ticket-name-${ticket.id}`} onClick={() => setTypeQuantity(ticket, count - 1)}><Minus className="h-4 w-4"/></Button>
                          <span className="w-8 text-center font-semibold" aria-live="polite">{count}</span>
                          <Button variant="outline" size="icon" aria-label="More tickets" aria-describedby={`ticket-name-${ticket.id}`} onClick={() => setTypeQuantity(ticket, count + 1)} disabled={count >= max}><Plus className="h-4 w-4"/></Button>
                        </div>
                      </div>}
                    </div>;
                  })}
                </div>
                {basketLines.length === 0 && !checkoutUnavailable && <p className="text-sm text-muted-foreground">{registrationId ? "Choose your ticket to continue." : seatedTypes.length === data.ticketTypes.length ? "Choose your seats to continue." : "Choose one or more tickets to continue."}</p>}
                {asksDay && (visitDays.length === 1
                  ? <p className="rounded-xl border p-4 text-sm"><span className="text-muted-foreground">Visit date</span><span className="ml-2 font-medium">{formatVisitDay(visitDays[0])}</span></p>
                  : visitDays.length > 0
                    ? <fieldset className="space-y-3 rounded-xl border p-4">
                      <legend className="sr-only">Which day will you visit?</legend>
                      <p aria-hidden="true" className="text-sm font-medium">Which day will you visit?</p>
                      <div className="flex flex-wrap gap-2">
                        {visitDays.map((day) => (
                          <label key={day} className={`relative inline-flex min-h-11 cursor-pointer items-center rounded-lg border px-4 text-sm font-medium transition-colors focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 ${visitDate === day ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted"}`}>
                            <input type="radio" name="visit-date" value={day} checked={visitDate === day} onChange={() => setVisitDate(day)} className="sr-only" />
                            {formatVisitDay(day)}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                    : <div className="space-y-2 rounded-xl border p-4">
                      <Label htmlFor="visit-date">Which day will you visit?</Label>
                      <Input id="visit-date" type="date" value={visitDate} min={startDate} max={endDate} onChange={(event) => setVisitDate(event.target.value)} />
                    </div>)}
                {groupTiers.length > 0 && (
                  <p className="rounded-lg border border-success/30 bg-success/5 p-3 text-sm" data-testid="group-discount-hint" aria-live="polite">
                    {nextTier
                      ? <>Add {nextTier.minQuantity - totalQuantity} more ticket{nextTier.minQuantity - totalQuantity === 1 ? "" : "s"} to save {formatPercent(nextTier.percentOff)}.{groupTier ? ` You already save ${formatPercent(groupTier.percentOff)}.` : ""}</>
                      : groupTier
                        ? <>You save {formatPercent(groupTier.percentOff)} for buying {groupTier.minQuantity} or more tickets.</>
                        : null}
                    <span className="mt-1 block text-xs text-muted-foreground">Group discounts: {groupTiers.map((tier) => `${tier.minQuantity}+ tickets ${formatPercent(tier.percentOff)} off`).join(" · ")}. Not combined with promo codes.</span>
                  </p>
                )}
                {checkoutUnavailable && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">Online ticket booking is not available for this event right now. Please try again later or contact the organizer.</p>}
                {basketLines.length > 0 && !visitDateValid && <p className="text-sm text-muted-foreground max-lg:hidden" role="status">Choose the day you will visit to continue.</p>}
                {/* A phone has the total and Continue in the bar at the bottom as soon as something is chosen. */}
                <Button className={basketLines.length > 0 ? "hidden w-full lg:inline-flex" : "w-full"} size="lg" onClick={beginCheckout} disabled={basketLines.length === 0 || checkoutUnavailable || !visitDateValid || !pricingReady}>Continue</Button>
                              </>}

              {step === "select" && basketLines.length > 0 && (
                <div role="region" aria-label="Your order" className="fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 px-4 py-3 shadow-lg backdrop-blur lg:hidden">
                  <div className="mx-auto flex max-w-xl items-center justify-between gap-3">
                    <div className="min-w-0" aria-live="polite">
                      <p className="text-xs text-muted-foreground">{totalQuantity} ticket{totalQuantity === 1 ? "" : "s"}{lostSeats ? <span className="font-medium text-warning-ink"> · a seat was just taken</span> : ""}</p>
                      {!visitDateValid && <p className="text-xs font-medium text-warning-ink">Choose your day first</p>}
                      <p className="text-lg font-bold">{pricingReady ? (total <= 0 ? "Free" : `₹${total.toLocaleString("en-IN")}`) : pricingQuery.isError ? "Unavailable" : "Calculating…"}</p>
                    </div>
                    <Button size="lg" onClick={beginCheckout} disabled={checkoutUnavailable || !visitDateValid || !pricingReady}>Continue</Button>
                  </div>
                </div>
              )}

              {step === "details" && <>
                {paymentFailed && (
                  <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">
                    <p className="font-medium">The payment didn't go through</p>
                    <p className="mt-1 text-muted-foreground">You don't have a ticket yet. Your details are still here, so you can try again. If your bank shows a charge, <Link to="/contact" className="font-medium text-primary underline-offset-4 hover:underline">tell us</Link> before you pay again.</p>
                  </div>
                )}
                {lostSeats && (
                  <div className="space-y-3 rounded-lg border border-warning/40 bg-warning/10 p-4 text-sm">
                    <div><p className="font-medium">{lostSeats.text}</p><p className="mt-1">Your order now has {totalQuantity} ticket{totalQuantity === 1 ? "" : "s"}.{lostSeats.promo ? " Please apply your promo code again." : ""}</p></div>
                    <div className="flex flex-wrap gap-2"><Button size="sm" onClick={handleBackToSelection}>Choose another seat</Button><Button size="sm" variant="outline" onClick={() => setLostSeats(null)}>Go on with {totalQuantity}</Button></div>
                  </div>
                )}
                {user && <div className="flex items-center gap-3 rounded-lg bg-primary/5 border border-primary/10 p-4"><User className="h-5 w-5 text-primary"/><div><p className="font-medium">Signed in</p><p className="text-sm text-muted-foreground">{user.email}</p></div></div>}
                <div className="grid sm:grid-cols-2 gap-4">
                  <div><Label htmlFor="attendee-name">Full name</Label><Input id="attendee-name" autoComplete="name" className="mt-2" value={attendee.name} onChange={(e) => setAttendee({...attendee,name:e.target.value})} maxLength={200} disabled={Boolean(activeReservationId)}/></div>
                  <div><Label htmlFor="attendee-email">Email</Label><Input id="attendee-email" type="email" autoComplete="email" inputMode="email" className="mt-2" value={attendee.email} onChange={(e) => setAttendee({...attendee,email:e.target.value})} maxLength={254} disabled={Boolean(activeReservationId)} aria-invalid={emailInvalid} aria-describedby={emailInvalid ? "attendee-email-error" : undefined}/>{emailInvalid && <p id="attendee-email-error" className="mt-1 text-xs text-destructive">Enter a valid email address, like name@example.com.</p>}</div>
                  <div><Label htmlFor="attendee-phone">Phone <span className="text-muted-foreground">(optional)</span></Label><Input id="attendee-phone" type="tel" autoComplete="tel" inputMode="tel" className="mt-2" value={attendee.phone} onChange={(e) => setAttendee({...attendee,phone:e.target.value})} maxLength={20} disabled={Boolean(activeReservationId)}/></div>
                </div>
                <CheckoutQuestionFields questions={questions} answers={answers} onChange={(questionId, answer) => setAnswers((current) => ({ ...current, [questionId]: answer }))} disabled={submitting} />
                {activeReservationId && <p className="text-xs text-muted-foreground">Your reservation is held. Retry payment with these details, or release the hold before changing your ticket or attendee information.</p>}
                {total > 0 && directAvailable && gatewayAvailable && <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">How do you want to pay?</legend>
                  {([["gateway", "Card, UPI or netbanking", "Paid and confirmed straight away."], ["direct", "Pay the organizer by UPI", "Scan their QR in your UPI app. Tickets are issued once the organizer confirms your payment."]] as const).map(([value, label, help]) => (
                    <label key={value} className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${paymentMethod === value ? "border-primary ring-2 ring-primary/20" : ""}`}>
                      <input type="radio" name="payment-method" value={value} checked={paymentMethod === value} onChange={() => setChosenMethod(value)} className="mt-1" disabled={submitting} />
                      <span><span className="block text-sm font-medium">{label}</span><span className="block text-xs text-muted-foreground">{help}</span></span>
                    </label>
                  ))}
                </fieldset>}
                {user && !activeReservationId && pricingRequired && basketLines.length > 0 && (
                  <PromoCodeBox
                    lines={basketLines.map((line) => ({ eventTicketTypeId: checkoutTicketTypeId(line.ticket), quantity: line.quantity }))}
                    // A registration ticket is always paid through the gateway.
                    paymentMethod={registrationId ? "gateway" : paymentMethod}
                    applied={appliedPromo}
                    onChange={setAppliedPromo}
                    disabled={submitting}
                  />
                )}
                {total > 0 && directAvailable && !gatewayAvailable && <p className="rounded-lg border p-3 text-sm text-muted-foreground">You'll pay the organizer directly by UPI. Your tickets are issued once they confirm your payment.</p>}
                <div className="rounded-lg border p-4 text-sm text-muted-foreground flex gap-3"><Clock className="h-4 w-4 mt-0.5 shrink-0"/>{total > 0 ? `We hold your tickets for ${holdMinutes} minutes once you continue to payment.` : "Your free tickets are reserved when you continue."}</div>
                {user && mobileTotal}
                <div className="flex gap-3"><Button variant="outline" onClick={handleBackToSelection} disabled={submitting || cancellingReservation}>{cancellingReservation ? "Releasing…" : "Back"}</Button>{user && <Button className="flex-1" onClick={createReservationAndOrder} disabled={submitting || !pricingReady || !attendee.name.trim() || !EMAIL_PATTERN.test(attendee.email.trim()) || unanswered !== null || lostSeats !== null}>{submitting ? "Holding your tickets…" : pricingReady && total <= 0 ? (totalQuantity > 1 ? "Get free tickets" : "Get free ticket") : "Continue to payment"}</Button>}</div>
              </>}

              {step === "payment" && directCheckout && <DirectUpiPayment orderId={confirmedOrderId} checkout={directCheckout} holdEnded={holdEnded} onStartAgain={() => { setHoldExpiresAt(null); handleBackToSelection(); }} onSubmitted={() => setHoldExpiresAt(null)} />}
              {step === "payment" && !directCheckout && <div className="py-6 text-center"><CreditCard className="mx-auto h-10 w-10 text-primary mb-3"/><h2 className="font-semibold text-lg">Complete payment</h2>
                {holdEnded ? <div role="alert" className="mx-auto mt-3 max-w-sm rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm"><p className="font-medium">Your hold ended.</p><p className="mt-1 text-muted-foreground">Tickets may still be available. Start again to get new ones.</p><Button className="mt-3" onClick={() => { setDialogOpen(false); setHoldExpiresAt(null); handleBackToSelection(); }}>Start again</Button></div>
                : <><p className="text-sm text-muted-foreground mt-1">We are holding your tickets while you pay.</p>{holdRemaining !== null && <p role="timer" aria-live="off" className={`mt-2 text-sm font-medium ${holdRemaining < 120000 ? "text-destructive" : "text-foreground"}`}>Held for {formatCountdown(holdRemaining)}{holdRemaining < 120000 ? " — finish soon" : ""}</p>}<Button className="mt-5" onClick={() => setDialogOpen(true)}>Open payment</Button></>}
              </div>}

              {step === "confirmed" && group && <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/40 p-3 text-sm"><p>Your friends can see that this seat is taken.</p><Button asChild size="sm" variant="outline"><Link to={`/together/${group}`}>See your friends' seats</Link></Button></div>}
              {step === "confirmed" && <OrderConfirmation orderId={confirmedOrderId} isFree={total <= 0} event={data.event} visitDate={asksDay && basketLines.every((line) => !line.ticket.allDays) ? visitDate || null : null} />}
            </CardContent>
          </Card>
        </div>
        <aside className={basketLines.length === 0 ? "hidden lg:block" : undefined}><Card className="sticky top-24"><CardHeader><CardTitle as="h2">Order summary</CardTitle></CardHeader><CardContent className="space-y-4">
          {data.event.coverImageUrl && <img src={data.event.coverImageUrl} alt="" className="w-full h-32 rounded-lg object-cover"/>}
          <div className="space-y-2">
            {basketLines.length === 0
              ? <p className="text-sm text-muted-foreground">Your tickets will show here.</p>
              : basketLines.map((line) => {
                const lineTotal = Number(line.ticket.price) * line.quantity;
                return <div key={line.ticket.id} className="space-y-1">
                  <div className="flex justify-between gap-3 text-sm"><span className="font-medium">{line.ticket.name} × {line.quantity}</span><span className="whitespace-nowrap">₹{lineTotal.toLocaleString("en-IN")}<ApproxPrice inr={lineTotal} /></span></div>
                  {line.ticket.seated && step !== "confirmed" && <ChosenSeats group={group} eventId={data.event.id} seatIds={seatChoices[line.ticket.id] ?? []} />}
                </div>;
              })}
            {pricingReady && attendeePaysPlatformFee && (pricingBreakdown?.platformFeeAmount ?? 0) > 0 && <div className="flex justify-between text-sm text-muted-foreground"><span>Platform fee</span><span>₹{pricingBreakdown!.platformFeeAmount.toLocaleString("en-IN")}</span></div>}
            {pricingReady && !payingDirect && pricingBreakdown?.processingFeePaidBy === "buyer" && pricingBreakdown.gatewayFeeAmount > 0 && <div className="flex justify-between text-sm text-muted-foreground"><span>Payment processing fee</span><span>₹{pricingBreakdown.gatewayFeeAmount.toLocaleString("en-IN")}</span></div>}
            {pricingReady && (pricingBreakdown?.taxAmount ?? 0) > 0 && <div className="flex justify-between text-sm text-muted-foreground"><span>Tax</span><span>₹{pricingBreakdown!.taxAmount.toLocaleString("en-IN")}</span></div>}
            {promoActive && appliedPromo!.discountAmount > 0 && <div className="flex justify-between text-sm text-success-ink"><span>Promo code {appliedPromo!.promoCode}</span><span>−₹{appliedPromo!.discountAmount.toLocaleString("en-IN")}</span></div>}
            {!promoActive && pricingReady && (pricingBreakdown?.discountAmount ?? 0) > 0 && <div className="flex justify-between text-sm text-success-ink" data-testid="group-discount-line"><span>{groupTier ? groupDiscountLabel(groupTier) : "Discount"}</span><span>−₹{pricingBreakdown!.discountAmount.toLocaleString("en-IN")}</span></div>}
            {pricingReady && pricingBreakdown?.feePaidBy === "organizer" && pricingBreakdown.platformFeeAmount > 0 && <p className="text-xs text-muted-foreground">The organizer covers the platform fee.</p>}
            {pricingRequired && pricingQuery.isError && <div role="alert" className="text-xs text-destructive">Current pricing could not be loaded. Checkout is paused until the quote is available.</div>}
            {pricingRequired && pricingQuery.isFetching && <p className="text-xs text-muted-foreground">Updating the current total…</p>}
            {pricingRequired && pricingQuery.isError && <Button variant="outline" size="sm" onClick={() => { void pricingQuery.refetch(); }}>Retry pricing</Button>}
          </div>
          {basketLines.length > 0 && <><div className="border-t pt-4 flex justify-between font-semibold"><span>Total</span><span>{pricingReady ? (total === 0 ? "Free" : `₹${total.toLocaleString("en-IN")}`) : pricingQuery.isError ? "Unavailable" : "Calculating…"}{pricingReady && <ApproxPrice inr={total} />}</span></div>
          {asksDay && visitDate && <div className="rounded-lg bg-muted/50 p-3 text-sm"><span className="text-muted-foreground">Visit date</span><p className="font-medium">{formatShortDate(visitDate)}</p></div>}
          <div className="text-xs text-muted-foreground space-y-2">{total > 0 && !payingDirect && <p className="flex gap-2"><ShieldCheck className="h-4 w-4 shrink-0"/>Secure payment</p>}{step !== "confirmed" && holdRemaining !== null && <p className="flex gap-2"><Clock className="h-4 w-4 shrink-0"/>{holdEnded ? "Hold ended" : `Held for ${formatCountdown(holdRemaining)}`}</p>}</div></>}
        </CardContent></Card></aside>
      </div>
    </main>
    {gateway && <PaymentGatewayDialog open={dialogOpen} onClose={() => setDialogOpen(false)} payment={gateway.payment} order={gateway.order} onSettled={handleSettled}/>}
    <Footer/>
  </div>;
}
