import { useMemo, useState } from "react";
import { ArrowLeft, Check, Clock, Minus, Package, Plus, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import { formatCountdown, useCountdown } from "@/hooks/useCountdown";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { useParticipationAddOns, useStallPlanOffer, type Participation, type ParticipationAddOn } from "@/hooks/exhibitor/useParticipations";
import { cn } from "@/lib/utils";
import { parseTerms } from "@/lib/eventTerms";
import type { Payment, PaymentOrder } from "@/hooks/usePayments";
import type { Business, StallBooking } from "@/types/exhibitor";
import { formatPlace } from "@/lib/place";
import { formatMoney } from "@/lib/money";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { missedRuleForExhibitor, planDay, planPartName, type StallPlanOffer, type StallSchedule } from "@/lib/stallPlan";

/** `order` is null when there is nothing to pay. */
export interface BookingReview { booking: StallBooking; payment: Payment; order: PaymentOrder | null; /** Set when this payment is the deposit of a payment plan. */ plan?: StallSchedule | null }
export type AddOnSelection = { addOnId: string; quantity: number };
/** How preparing the booking went; a refused promo code comes back as its reason. */
export type InitiateResult = { ok: boolean; promoError?: string };

const money = (value: number | string | null | undefined) =>
  formatMoney(Number(value ?? 0), { fixed: true });

function Stepper({ step, last }: { step: 1 | 2 | 3; last: "Payment" | "Confirm" }) {
  const STEPS = ["Review", "Add-ons", last];
  return (
    <ol className="flex items-center gap-2" aria-label="Booking progress">
      {STEPS.map((label, index) => {
        const number = index + 1;
        const done = number < step;
        const current = number === step;
        return (
          <li key={label} className="flex flex-1 items-center gap-2 last:flex-none" aria-current={current ? "step" : undefined}>
            <span
              className={cn(
                "flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 text-sm font-semibold",
                done && "border-primary bg-primary text-primary-foreground",
                current && "border-primary bg-primary text-primary-foreground",
                !done && !current && "border-border bg-muted text-muted-foreground",
              )}
              aria-hidden="true"
            >
              {done ? <Check className="h-4 w-4" /> : number}
            </span>
            <span className={cn("text-xs font-medium", current ? "text-foreground" : "text-muted-foreground")}>
              {label}<span className="sr-only">{done ? " (done)" : current ? " (current)" : ""}</span>
            </span>
            {number < STEPS.length && <span className={cn("h-0.5 flex-1 rounded", done ? "bg-primary" : "bg-border")} aria-hidden="true" />}
          </li>
        );
      })}
    </ol>
  );
}

function Row({ label, value, strong }: { label: string; value: React.ReactNode; strong?: boolean }) {
  return (
    <div className={cn("flex items-start justify-between gap-4 text-sm", strong && "font-semibold")}>
      <span className={strong ? undefined : "text-muted-foreground"}>{label}</span>
      <span className="text-right">{value}</span>
    </div>
  );
}

/** The later payments of a plan and what happens when one is missed. */
function LaterPayments({ plan }: { plan: Pick<StallPlanOffer, "missedRule" | "graceDays" | "parts"> }) {
  return (
    <>
      {plan.parts.filter((part) => part.number > 0).map((part) => (
        <Row key={part.number} label={`${planPartName(part.number)}, by ${planDay(part.dueOn)}`} value={money(part.amount)} />
      ))}
      <p className="text-xs text-muted-foreground">{missedRuleForExhibitor(plan, plan.parts[0].amount)}</p>
    </>
  );
}

const PAY_CHOICE = "flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-border p-3 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5";

/** Pay it all now, or a deposit now and the rest on the organizer's dates. */
function PayChoice({ offer, inParts, onChange, disabled }: { offer: StallPlanOffer; inParts: boolean; onChange: (inParts: boolean) => void; disabled: boolean }) {
  return (
    <section className="space-y-2">
      <h3 id="pay-choice" className="text-sm font-semibold">How do you want to pay?</h3>
      <RadioGroup aria-labelledby="pay-choice" value={inParts ? "parts" : "full"} onValueChange={(value) => onChange(value === "parts")} disabled={disabled}>
        <label className={PAY_CHOICE}>
          <RadioGroupItem value="full" className="mt-0.5" />
          <span className="text-sm font-medium">Pay {formatMoney(offer.total)} now</span>
        </label>
        <label className={PAY_CHOICE}>
          <RadioGroupItem value="parts" className="mt-0.5" />
          <span className="min-w-0 flex-1 space-y-1 text-sm">
            <span className="block font-medium">Pay {formatMoney(offer.parts[0].amount)} now, the rest later</span>
            <span className="block text-xs text-muted-foreground">{offer.parts.length} payments, no interest.</span>
          </span>
        </label>
      </RadioGroup>
      {inParts && <div ref={(node) => node?.scrollIntoView({ block: "nearest" })} className="space-y-2 rounded-xl bg-muted/40 p-3"><LaterPayments plan={offer} /></div>}
    </section>
  );
}

interface Props {
  participation: Participation;
  business: Business | undefined;
  contactName?: string;
  /** Present once the server has created the booking, payment and gateway order. */
  review: BookingReview | null;
  /** True while the server is creating (or resuming) the booking. */
  initiating: boolean;
  /** A payment is already in flight: add-ons are locked, go straight to payment. */
  resuming: boolean;
  onClose: () => void;
  /** Resolves ok once the booking is prepared; otherwise the user may adjust add-ons or the promo code and retry. */
  onInitiate: (selections: AddOnSelection[], promoCode?: string, plan?: boolean) => Promise<InitiateResult>;
  onPay: () => void;
  /** Confirms a booking with nothing to pay. */
  onConfirmFree: () => void;
  confirming: boolean;
  /** The hold ran out: back to choosing a stall. */
  onChooseAgain: () => void;
}

/**
 * Three-step stall booking: Review → Add-ons → Payment. Server rules are unchanged:
 * the stall is already reserved, add-on prices and quantities are re-verified by the
 * server when step 3 is prepared, and nothing is confirmed until the payment is verified.
 */
export function BookingWizard({ participation, business, contactName, review, initiating, resuming, onClose, onInitiate, onPay, onConfirmFree, confirming, onChooseAgain }: Props) {
  const [localStep, setLocalStep] = useState<1 | 2>(1);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [termsAccepted, setTermsAccepted] = useState(false);
  // The organizer's promo code, if the exhibitor has one; the server checks and prices it on Continue.
  const [promoOpen, setPromoOpen] = useState(false);
  const [promoCode, setPromoCode] = useState("");
  const [promoError, setPromoError] = useState<string | null>(null);
  const [inParts, setInParts] = useState(false);
  const step: 1 | 2 | 3 = resuming || review ? 3 : localStep;
  const free = !!review && Number(review.payment.amount) === 0;
  // The unpaid hold runs on the server's clock; once payment starts the hold no longer lapses this way.
  const holdLeft = useCountdown(step < 3 ? participation.holdExpiresAt : null);
  const holdExpired = holdLeft === 0;

  // Add-ons are locked once the booking is prepared (the server stops serving them), so only
  // fetch while choosing them; step 3 uses the saved add-on lines from the booking itself.
  // Once the user proceeds, the booking is being prepared and add-ons lock server-side. Keep
  // the query off for good unless preparing fails, so a refetch can never race the lock.
  const [proceeded, setProceeded] = useState(false);
  const addOnsQuery = useParticipationAddOns(participation.id, { enabled: step !== 3 && !proceeded && !resuming });
  const addOns = useMemo(() => addOnsQuery.data ?? [], [addOnsQuery.data]);
  const stall = participation.stalls?.[0];
  const stallPrice = Number(stall?.price ?? 0);
  const selections = useMemo(
    () => addOns.map((item) => ({ addOnId: item.id, quantity: quantities[item.id] ?? 0 })).filter((item) => item.quantity > 0),
    [addOns, quantities],
  );
  const addOnTotal = addOns.reduce((sum, item) => sum + Number(item.price) * (quantities[item.id] ?? 0), 0);
  // Asked for from the first step, so the choice is there when they reach it. Nobody moves on before the answer:
  // once the booking is prepared it can't be changed to paying in parts.
  const offerQuery = useStallPlanOffer(participation.id, selections, step !== 3 && !!stall && !proceeded && !resuming);
  const offer = offerQuery.data ?? null;
  const payInParts = inParts && offer !== null;
  const plan = review?.plan ?? null;
  const exhibition = participation.exhibition;
  const terms = parseTerms(exhibition?.terms);
  const needsTerms = Boolean(exhibition?.terms);
  const setQuantity = (item: ParticipationAddOn, next: number) =>
    setQuantities((current) => ({ ...current, [item.id]: Math.min(Math.max(next, 0), item.maxQuantityPerBooking) }));

  const goBack = () => {
    if (step === 2) setLocalStep(1);
    else if (step === 3 && !resuming) onClose(); // the booking is prepared: leave and resume from My Bookings
    else onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !initiating && !confirming && onClose()}>
      <DialogContent className="flex max-h-[100dvh] w-full max-w-lg flex-col gap-0 overflow-hidden p-0 sm:max-h-[90vh] sm:rounded-2xl">
        <div className="space-y-4 border-b border-border px-5 pb-4 pt-5 pr-12">
          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" size="icon" className="h-11 w-11 -ml-3" onClick={goBack} disabled={initiating} aria-label={step === 1 ? "Close booking" : "Back"}>
              <ArrowLeft className="h-5 w-5" />
            </Button>
            <DialogTitle className="text-lg">Complete booking</DialogTitle>
          </div>
          <DialogDescription className="sr-only">Review your stall, choose optional add-ons and pay to confirm.</DialogDescription>
          <Stepper step={step} last={free ? "Confirm" : "Payment"} />
          {holdLeft !== null && (
            holdExpired ? (
              <p role="alert" className="flex items-center gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive-ink">
                <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
                Your hold on this stall has ended. Choose a stall again; this one may still be free.
              </p>
            ) : (
              <p className={cn("flex items-center gap-2 rounded-lg px-3 py-2 text-sm", holdLeft < 5 * 60 * 1000 ? "bg-warning/15 text-warning-ink" : "bg-muted text-muted-foreground")}>
                <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Stall held for you for <span className="font-semibold tabular-nums" aria-hidden="true">{formatCountdown(holdLeft)}</span><span className="sr-only">{Math.ceil(holdLeft / 60000)} more minutes</span></span>
              </p>
            )
          )}
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
          {step === 1 && (
            <>
              <section className="space-y-1 rounded-xl border border-border p-4">
                <h3 className="text-sm font-semibold">Exhibition details</h3>
                <p className="font-medium">{exhibition?.name ?? "Exhibition"}</p>
                <p className="text-sm text-muted-foreground">{formatPlace(exhibition?.venue, exhibition?.city) || "Venue to be announced"}</p>
              </section>
              <section className="space-y-2 rounded-xl border border-border p-4">
                <h3 className="text-sm font-semibold">Selected stall</h3>
                {stall ? (
                  <div className="flex items-center justify-between gap-3 rounded-lg bg-muted/60 p-3">
                    <div>
                      <p className="font-mono font-semibold">{stall.code ?? stall.id.slice(0, 6)}</p>
                      <p className="text-xs capitalize text-muted-foreground">{[stall.stallType, stall.size].filter(Boolean).join(" · ") || "Exhibition stall"}</p>
                    </div>
                    <p className="font-semibold">{money(stall.price)}</p>
                  </div>
                ) : <p className="text-sm text-muted-foreground">No stall is reserved for this booking.</p>}
              </section>
              <section className="space-y-2 rounded-xl border border-border p-4">
                <h3 className="text-sm font-semibold">Business details</h3>
                <Row label="Business name" value={business?.companyName ?? <Link to="/exhibitor-dashboard/business/profile" className="text-primary hover:underline">Add business name</Link>} />
                <Row label="GSTIN" value={business?.gst ? <span className="font-mono text-xs">{business.gst}</span> : <Link to="/exhibitor-dashboard/business/bank" className="text-primary hover:underline">Add GSTIN for a GST invoice</Link>} />
                <Row label="Contact" value={contactName ?? "—"} />
              </section>
            </>
          )}

          {step === 2 && (
            <>
              {addOns.length > 0 && <p className="text-sm text-muted-foreground">Add optional extras to your stall.</p>}
              {addOnsQuery.isLoading ? (
                <LoadingState label="Loading available add-ons..." />
              ) : addOnsQuery.isError ? (
                <ErrorState title="Couldn't load booking add-ons" description="Retry before continuing so the booking includes every available optional service." onRetry={() => void addOnsQuery.refetch()} />
              ) : addOns.length === 0 ? (
                <p className="text-sm text-muted-foreground">There are no extras to add for this event.</p>
              ) : (
                <ul className="space-y-3">
                  {addOns.map((item) => {
                    const quantity = quantities[item.id] ?? 0;
                    return (
                      <li key={item.id} className="flex items-center gap-3 rounded-xl border border-border p-3">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground"><Package className="h-5 w-5" aria-hidden="true" /></div>
                        <div className="min-w-0 flex-1">
                          <p className="font-medium leading-tight">{item.name}</p>
                          {item.description && <p className="line-clamp-2 text-xs text-muted-foreground">{item.description}</p>}
                          <p className="mt-0.5 text-sm font-semibold">{money(item.price)}</p>
                          <p className="text-xs text-muted-foreground">Max {item.maxQuantityPerBooking} per booking</p>
                        </div>
                        <div className="flex items-center gap-2" role="group" aria-label={`${item.name} quantity`}>
                          <Button type="button" variant="outline" size="icon" className="h-11 w-11 rounded-full" disabled={quantity <= 0 || initiating} onClick={() => setQuantity(item, quantity - 1)} aria-label={`Remove one ${item.name}`}>
                            <Minus className="h-4 w-4" />
                          </Button>
                          <span className="w-5 text-center text-sm font-semibold tabular-nums" aria-live="polite">{quantity}</span>
                          <Button type="button" size="icon" className="h-11 w-11 rounded-full" disabled={quantity >= item.maxQuantityPerBooking || initiating} onClick={() => setQuantity(item, quantity + 1)} aria-label={`Add one ${item.name}`}>
                            <Plus className="h-4 w-4" />
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              {offer && <PayChoice offer={offer} inParts={inParts} onChange={setInParts} disabled={initiating} />}
              {offerQuery.isLoading && !addOnsQuery.isLoading && <p role="status" className="text-sm text-muted-foreground">Checking how you can pay...</p>}
              {offerQuery.isError && (
                <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3 text-sm">
                  <span>{inParts ? "We couldn't update your payment plan." : "We couldn't check if you can pay in parts."}</span>
                  <Button type="button" variant="outline" className="h-11" disabled={offerQuery.isFetching} onClick={() => void offerQuery.refetch()}>Try again</Button>
                </div>
              )}
              {payInParts ? null : promoOpen ? (
                <div className="space-y-2">
                  <Label htmlFor="stall-promo-code">Promo code</Label>
                  <Input
                    id="stall-promo-code"
                    value={promoCode}
                    onChange={(e) => { setPromoCode(e.target.value); setPromoError(null); }}
                    maxLength={40}
                    autoComplete="off"
                    autoCapitalize="characters"
                    disabled={initiating}
                    aria-invalid={Boolean(promoError)}
                    aria-describedby={promoError ? "stall-promo-code-error" : "stall-promo-code-hint"}
                  />
                  {promoError
                    ? <p id="stall-promo-code-error" role="alert" className="text-xs text-destructive">{promoError}</p>
                    : <p id="stall-promo-code-hint" className="text-xs text-muted-foreground">Checked when you continue. The discount shows on the next step.</p>}
                </div>
              ) : (
                <button type="button" className="text-sm font-medium text-primary underline-offset-4 hover:underline" onClick={() => setPromoOpen(true)}>Have a promo code?</button>
              )}
            </>
          )}

          {step === 3 && (
            !review ? (
              <LoadingState label={resuming ? "Loading your pending booking..." : "Preparing your booking..."} />
            ) : (
              <>
                <section className="space-y-2 rounded-xl border border-border p-4">
                  <h3 className="text-sm font-semibold">{free ? "Booking summary" : "Payment summary"}</h3>
                  <Row label={`Stall ${stall?.code ?? ""}`.trim()} value={money(stall?.price)} />
                  {(review.booking.addOnItems ?? []).map((item) => (
                    <Row key={item.id} label={`${item.name} × ${item.quantity}`} value={money(item.lineTotal)} />
                  ))}
                  {plan && (review.booking.addOnItems ?? []).length > 0 && <div className="border-t border-border pt-2"><Row label="Stall and extras" value={money(plan.total)} /></div>}
                  <div className="border-t border-border pt-2"><Row label={plan ? "Deposit" : "Subtotal"} value={money(review.payment.baseAmount)} /></div>
                  {Number(review.payment.platformFeeAmount ?? 0) > 0 && (
                    <Row label={`Platform fee${review.payment.feePaidBy === "organizer" ? " (paid by organizer)" : ""}`} value={money(review.payment.platformFeeAmount)} />
                  )}
                  {review.payment.processingFeePaidBy === "buyer" && Number(review.payment.gatewayFeeAmount ?? 0) > 0 && (
                    <Row label="Payment processing fee" value={money(review.payment.gatewayFeeAmount)} />
                  )}
                  {Number(review.payment.taxAmount ?? 0) > 0 && <Row label="Tax (GST)" value={money(review.payment.taxAmount)} />}
                  {Number(review.payment.discountAmount ?? 0) > 0 && <Row label="Discount" value={`−${money(review.payment.discountAmount)}`} />}
                  <div className="border-t border-border pt-2"><Row strong label={plan ? "To pay now" : "Total"} value={`${money(review.payment.amount)} ${review.payment.currency}`} /></div>
                  {review.payment.processingFeePaidBy !== "buyer" && Number(review.payment.gatewayFeeAmount ?? 0) > 0 && (
                    <p className="text-xs text-muted-foreground">The organizer covers the payment processing fee.</p>
                  )}
                </section>

                {plan && (
                  <section className="space-y-2 rounded-xl border border-border p-4">
                    <h3 className="text-sm font-semibold">To pay later</h3>
                    <LaterPayments plan={{ ...plan, parts: plan.instalments }} />
                  </section>
                )}

                {!free && (
                  <section className="space-y-1 rounded-xl border border-border p-4">
                    <h3 className="text-sm font-semibold">Payment method</h3>
                    <p className="text-sm text-muted-foreground">Choose UPI, card or net banking on the secure payment screen that opens next.</p>
                  </section>
                )}

                {!free && exhibition?.refundPolicy && (
                  <section className="space-y-1 rounded-xl bg-muted/40 p-4">
                    <h3 className="text-sm font-semibold">Refund policy</h3>
                    <p className="whitespace-pre-wrap text-sm text-muted-foreground">{exhibition.refundPolicy}</p>
                  </section>
                )}
                {needsTerms && (
                  <section className="space-y-3 rounded-xl bg-muted/40 p-4">
                    <h3 className="text-sm font-semibold">Booking terms</h3>
                    <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
                      {terms.map((term, index) => <li key={`${index}-${term}`}>{term}</li>)}
                    </ol>
                    <label className="flex min-h-11 items-start gap-3 text-sm">
                      <input type="checkbox" className="mt-1 h-5 w-5" checked={termsAccepted} onChange={(event) => setTermsAccepted(event.target.checked)} />
                      <span>I have read and agree to the booking terms.</span>
                    </label>
                  </section>
                )}
                <p className="flex items-start gap-2 rounded-xl bg-success/10 p-3 text-xs text-success-ink">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  {free ? "There is nothing to pay. The stall is yours as soon as you confirm." : plan ? "Secure payment. The stall is yours once the deposit is verified. Your entry pass is ready when everything is paid." : "Secure payment. Your booking is confirmed only after the payment is verified."}
                </p>
              </>
            )
          )}
        </div>

        <div className="space-y-2 border-t border-border bg-card px-5 py-4">
          {step === 2 && (
            <div className="flex items-baseline justify-between">
              <span className="text-sm text-muted-foreground">{payInParts ? "To pay now" : "Estimated total"} <span className="text-xs">(before tax)</span></span>
              <span className="text-lg font-semibold">{money(payInParts ? offer.parts[0].amount : stallPrice + addOnTotal)}</span>
            </div>
          )}
          {step < 3 && holdExpired && (
            <Button className="h-12 w-full" onClick={onChooseAgain}>Choose a stall again</Button>
          )}
          {step === 1 && !holdExpired && (
            <Button className="h-12 w-full" onClick={() => setLocalStep(2)} disabled={!stall}>Continue</Button>
          )}
          {step === 2 && !holdExpired && (
            <Button
              className="h-12 w-full"
              onClick={() => {
                setProceeded(true);
                setPromoError(null);
                void onInitiate(selections, promoCode.trim() || undefined, payInParts).then((result) => {
                  if (result.ok) return;
                  setProceeded(false);
                  if (result.promoError) setPromoError(result.promoError);
                });
              }}
              disabled={addOnsQuery.isLoading || addOnsQuery.isError || offerQuery.isLoading || (offerQuery.isError && inParts) || initiating}
            >
              {initiating ? "Preparing booking..." : "Continue"}
            </Button>
          )}
          {step === 3 && (
            <>
              {review && needsTerms && !termsAccepted && (
                <p id="pay-blocked-reason" className="text-center text-xs text-muted-foreground">Tick “I have read and agree to the booking terms” above to {free ? "confirm" : "pay"}.</p>
              )}
              <Button className="h-12 w-full" onClick={free ? onConfirmFree : onPay} disabled={!review || confirming || (needsTerms && !termsAccepted)} aria-describedby={review && needsTerms && !termsAccepted ? "pay-blocked-reason" : undefined}>
                {!review ? "Loading..." : free ? (confirming ? "Confirming..." : "Confirm booking") : `Pay ${money(review.payment.amount)}`}
              </Button>
              <Button type="button" variant="ghost" className="h-11 w-full" onClick={onClose} disabled={confirming}>Review later</Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
