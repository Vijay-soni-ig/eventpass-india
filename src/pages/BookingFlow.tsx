import { useEffect, useState } from "react";
import { Navigate, useParams, useSearchParams, useNavigate, Link } from "react-router-dom";
import {
  Calendar,
  MapPin,
  ChevronLeft,
  Minus,
  Plus,
  CreditCard,
  Smartphone,
  Building,
  Check,
  AlertCircle,
  QrCode,
  Download,
  Mail,
  Ticket,
  User,
  Phone,
  Shield,
  Clock,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Separator } from "@/components/ui/separator";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { usePublicExhibition } from "@/hooks/usePublicExhibitions";
import { useCreateTicketBooking, useTicketQr } from "@/hooks/exhibitor/useBookings";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { PaymentGatewayDialog } from "@/components/payments/PaymentGatewayDialog";
import type { Payment, PaymentOrder } from "@/hooks/usePayments";
import { usePricingQuote } from "@/hooks/usePricingQuote";
import { getBookingIntentKey, saveBookingDraft, loadBookingDraft } from "@/lib/bookingIntent";
import { visitDateRange } from "@/lib/eventDates";

type BookingStep = "tickets" | "details" | "payment" | "confirmation";

const BookingFlow = () => {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const createBooking = useCreateTicketBooking();

  const ticketId = searchParams.get("ticket");
  const registrationId = searchParams.get("registration");
  const remainingParam = Number(searchParams.get("remaining"));
  const maxQuantity = Number.isFinite(remainingParam) && remainingParam > 0 ? Math.min(10, remainingParam) : 10;
  const requestedQuantityValue = Number(searchParams.get("quantity"));
  const requestedQuantity = Number.isSafeInteger(requestedQuantityValue) && requestedQuantityValue > 0 ? Math.min(maxQuantity, requestedQuantityValue) : 1;
  const requestedVisitDate = searchParams.get("visitDate")?.trim() || "";
  // The quantity was already chosen on the ticket picker: show it as a summary instead of asking again.
  const quantityPreselected = searchParams.has("quantity");
  const [editingQuantity, setEditingQuantity] = useState(false);
  const showQuantityStepper = !quantityPreselected || editingQuantity;
  const { data: exhibition, isLoading } = usePublicExhibition(id);
  const selectedTicketType = exhibition?.ticketTypes?.find((t) => t.id === ticketId);
  // Phase 23.1 — ExhibitionDetail already knows the real remaining stock
  // (same number routes/bookings.ts's assertTicketTypeHasStock enforces)
  // and carries it forward via this query param so the stepper here can
  // cap itself against it instead of a blind fixed number. This is a UX
  // preview only: the server independently re-validates real stock at
  // submit time regardless of what this cap allowed the visitor to select.
  // Phase 23.4 — restore a quantity/date selection saved just before a
  // logged-out visitor was redirected to /auth (see handleNextStep's
  // "tickets" branch below). Lazy-initialized since `ticketId` (from the URL)
  // is already available at this point, before `exhibition` itself has
  // loaded.
  const draft = ticketId ? loadBookingDraft(id ?? "", ticketId) : null;
  const [step, setStep] = useState<BookingStep>("tickets");
  const [quantity, setQuantity] = useState(Math.max(1, Math.min(maxQuantity, draft?.quantity ?? requestedQuantity)));
  const [visitDate, setVisitDate] = useState(draft?.visitDate ?? requestedVisitDate);
  // Prefill from the signed-in account so visitors don't retype what we already know.
  const [userDetails, setUserDetails] = useState({
    name: user?.fullName ?? "",
    email: user?.email ?? "",
    phone: user?.phone ?? "",
  });
  useEffect(() => {
    if (!user) return;
    setUserDetails((current) => ({
      name: current.name || user.fullName || "",
      email: current.email || user.email || "",
      phone: current.phone || user.phone || "",
    }));
  }, [user]);
  const [bookingId, setBookingId] = useState("");
  const [fullBookingId, setFullBookingId] = useState<string | undefined>(undefined);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [gateway, setGateway] = useState<{ payment: Payment; order: PaymentOrder } | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [paymentFailed, setPaymentFailed] = useState(false);

  const { data: ticketQr } = useTicketQr(step === "confirmation" ? fullBookingId : undefined);

  // Computed before any early return so hook order stays stable — these
  // read from `exhibition`/`selectedTicketType` defensively since either
  // may still be undefined the first render or two.
  const ticketPriceForQuote = selectedTicketType ? Number(selectedTicketType.price) : 0;
  const subtotalForQuote = ticketPriceForQuote * quantity;
  // Server-authoritative — mirrors exactly what routes/bookings.ts will
  // independently recompute when the booking is actually created. Never
  // locally fabricated (see the removed convenienceFee/gst constants this
  // replaces).
  const { data: pricingBreakdown } = usePricingQuote(
    subtotalForQuote,
    exhibition?.eventId ? { eventId: exhibition.eventId, kind: "ticket" } : undefined,
  );

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background">
        <Header />
        <main>
        <div className="container mx-auto py-20 text-center text-muted-foreground">Loading...</div>
        </main>
        <Footer />
      </div>
    );
  }

  // Once the server enables the linked Exhibition cutover, the legacy
  // /book/:id URL must not remain a second path for creating TicketBooking
  // records. Preserve the visitor's selection and attribution while moving
  // direct links/bookmarks to the canonical Event reservation/order flow.
  if (exhibition?.linkedEventCheckoutEnabled && exhibition.eventId) {
    const params = new URLSearchParams(searchParams);
    if (ticketId) params.set("ticket", ticketId);
    else params.delete("ticket");
    params.set("quantity", String(quantity));
    if (visitDate) params.set("visitDate", visitDate);
    else params.delete("visitDate");
    if (registrationId) params.set("registration", registrationId);
    else params.delete("registration");
    // Stock is reloaded from the canonical Event catalog; never carry a
    // legacy availability snapshot across the checkout boundary.
    params.delete("remaining");
    return <Navigate to={`/event/${exhibition.eventId}/tickets?${params.toString()}`} replace />;
  }

  if (!exhibition || !selectedTicketType) {
    return (
      <div className="min-h-screen bg-background">
        <Header />
        <main>
        <div className="container mx-auto py-20 text-center">
          <div className="w-20 h-20 rounded-full bg-destructive/10 flex items-center justify-center mx-auto mb-6">
            <AlertCircle className="w-10 h-10 text-destructive" />
          </div>
          <h1 className="font-display text-3xl mb-4">Booking error</h1>
          <p className="text-muted-foreground mb-6">
            Unable to process your booking. Please try again.
          </p>
          <Button onClick={() => navigate("/exhibitions")}>Browse Exhibitions</Button>
        </div>
        </main>
        <Footer />
      </div>
    );
  }

  const ticketPrice = Number(selectedTicketType.price);
  const subtotal = ticketPrice * quantity;
  // Falls back to a zero-fee/zero-tax breakdown for the brief moment before
  // the quote resolves — matches the current launch pricing version exactly
  // (platform fee = none, tax = unconfigured), so there's no visible flash
  // of a wrong number; once a real fee/tax is ever configured, this
  // fallback simply stops being an accurate preview until the real quote
  // loads, which is a strict improvement over the previous fabricated math.
  const platformFee = pricingBreakdown?.platformFeeAmount ?? 0;
  const gst = pricingBreakdown?.taxAmount ?? 0;
  const processingFee = pricingBreakdown?.processingFeePaidBy === "buyer" ? pricingBreakdown.gatewayFeeAmount : 0;
  const total = pricingBreakdown?.totalAmount ?? subtotal;

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  };

  const handleNextStep = async () => {
    if (step === "tickets") {
      // Phase 23.4 — moved the auth requirement from the payment step (the
      // very last action) to here, right after the visitor has picked a
      // ticket/quantity/date and before asking for attendee details — this
      // matches the flow order the audit's own spec calls for (Continue →
      // Authentication if required → visitor information), instead of
      // surprising a signed-out visitor only after they've already filled in
      // their name/email/phone. The selection is saved first so it survives
      // the /auth redirect and round-trip (see loadBookingDraft above).
      if (!user) {
        saveBookingDraft(exhibition.id, selectedTicketType.id, { quantity, visitDate });
        toast("Please sign in", { description: "You need an account to continue your booking." });
        navigate(`/auth?redirect=${encodeURIComponent(`${window.location.pathname}${window.location.search}`)}`);
        return;
      }
      setStep("details");
    } else if (step === "details") setStep("payment");
    else if (step === "payment") {
      // Defensive fallback, not the primary gate (that's the "tickets"
      // branch above) — this only fires if the session expired/was revoked
      // after the visitor had already passed that earlier check. Ticket/
      // quantity/date are re-saved so they still survive the round-trip;
      // the attendee-details form itself is not persisted (a much rarer
      // edge case not worth the added complexity for this phase).
      if (!user) {
        saveBookingDraft(exhibition.id, selectedTicketType.id, { quantity, visitDate });
        toast.error("Please sign in", { description: "Your session expired. Please sign in again to continue." });
        navigate(`/auth?redirect=${encodeURIComponent(`${window.location.pathname}${window.location.search}`)}`);
        return;
      }
      // A previous attempt on this same booking failed — reopen the same
      // payment/order rather than creating a brand new booking.
      if (paymentFailed && gateway) {
        setPaymentFailed(false);
        setDialogOpen(true);
        return;
      }
      setIsSubmitting(true);
      setPaymentFailed(false);
      try {
        const { booking, payment, order } = await createBooking.mutateAsync({
          exhibitionId: exhibition.id,
          ticketTypeId: selectedTicketType.id,
          attendeeName: userDetails.name,
          attendeeEmail: userDetails.email,
          attendeePhone: userDetails.phone,
          quantity,
          visitDate,
          registrationId: registrationId || undefined,
          idempotencyKey: getBookingIntentKey(exhibition.id, selectedTicketType.id, quantity, visitDate),
        });
        setBookingId(booking.id.slice(0, 8).toUpperCase());
        setFullBookingId(booking.id);
        if (payment.status === "paid" || !order) {
          // Free ticket — the server already marked it paid; there's no
          // gateway to route through.
          setStep("confirmation");
        } else {
          // The booking now exists but is unpaid — opening the gateway
          // dialog is the only way to actually reach "confirmation", and
          // only a server-verified "paid" outcome gets there.
          setGateway({ payment, order });
          setDialogOpen(true);
        }
      } catch (err) {
        toast.error("Booking failed", {
          description: err instanceof Error ? err.message : "Please try again.",
        });
      } finally {
        setIsSubmitting(false);
      }
    }
  };

  // Phase 23.1 — the old button had no onClick at all (dead UI, per the
  // funnel audit). No ticket-PDF/export infrastructure exists anywhere in
  // this project, and building one is out of this phase's scope — but the
  // QR is already a real client-side data: URL (useTicketQr), so a genuine,
  // functional "save the QR image" download needs no new backend.
  const handleDownloadQr = () => {
    if (!ticketQr?.qrImage) return;
    const link = document.createElement("a");
    link.href = ticketQr.qrImage;
    link.download = `exhibittix-ticket-${bookingId || "qr"}.png`;
    link.click();
  };

  const handlePaymentSettled = (status: Payment["status"]) => {
    setDialogOpen(false);
    if (status === "paid") {
      setStep("confirmation");
    } else {
      setPaymentFailed(true);
    }
  };

  const handlePrevStep = () => {
    if (step === "details") setStep("tickets");
    else if (step === "payment") setStep("details");
    else if (step === "tickets") navigate(`/exhibition/${id}`);
  };

  const steps = [
    { id: "tickets", label: "Tickets", icon: Ticket },
    { id: "details", label: "Details", icon: User },
    { id: "payment", label: "Payment", icon: CreditCard },
    { id: "confirmation", label: "Done", icon: Check },
  ];

  const currentStepIndex = steps.findIndex((s) => s.id === step);

  return (
    <div className="min-h-screen bg-muted/30">
      <Header />
      <main>

      {/* Progress Bar - Clean & Prominent */}
      <div className="bg-card border-b sticky top-16 lg:top-20 z-40">
        <div className="container mx-auto py-4">
          <div className="flex items-center justify-center max-w-xl mx-auto">
            {steps.map((s, index) => (
              <div key={s.id} className={`flex items-center ${index < steps.length - 1 ? "flex-1 sm:flex-none" : ""}`}>
                <div
                  className={`flex flex-col items-center ${
                    index <= currentStepIndex ? "text-primary" : "text-muted-foreground"
                  }`}
                >
                  <div
                    className={`w-10 h-10 rounded-full flex items-center justify-center text-sm font-medium transition-all ${
                      index < currentStepIndex
                        ? "bg-primary text-primary-foreground"
                        : index === currentStepIndex
                        ? "bg-primary text-primary-foreground ring-4 ring-primary/20"
                        : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {index < currentStepIndex ? (
                      <Check className="w-5 h-5" />
                    ) : (
                      <s.icon className="w-5 h-5" />
                    )}
                  </div>
                  <span className="text-xs font-medium mt-1.5 hidden sm:block">{s.label}</span>
                </div>
                {index < steps.length - 1 && (
                  <div
                    className={`flex-1 sm:flex-none sm:w-24 h-1 mx-2 rounded-full transition-colors ${
                      index < currentStepIndex ? "bg-primary" : "bg-muted"
                    }`}
                  />
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="container mx-auto py-8">
        <div className="grid lg:grid-cols-3 gap-8">
          {/* Main Content */}
          <div className="min-w-0 lg:col-span-2">
            {/* Back Button */}
            {step !== "confirmation" && (
              <Button
                variant="ghost"
                className="mb-6 -ml-2"
                onClick={handlePrevStep}
              >
                <ChevronLeft className="w-4 h-4 mr-1" />
                Back
              </Button>
            )}

            {/* Step 1: Tickets */}
            {step === "tickets" && (
              <Card className="border-0 shadow-lg">
                <CardHeader className="pb-2">
                  <CardTitle className="font-display text-xl">{quantityPreselected ? "Choose your visit date" : "Select Quantity & Date"}</CardTitle>
                  <p className="text-muted-foreground text-sm">{quantityPreselected ? "Pick the day you'd like to visit" : "Choose how many tickets and when you'd like to visit"}</p>
                </CardHeader>
                <CardContent className="space-y-6">
                  {/* Selected Ticket Display */}
                  <div className="p-5 rounded-xl bg-primary/5 border border-primary/20">
                    <div className="flex justify-between items-start gap-4">
                      <div className="flex-1">
                        <Badge className="mb-2 bg-primary text-primary-foreground">
                          <Check className="w-3 h-3 mr-1" />
                          Selected
                        </Badge>
                        <h3 className="font-display font-semibold text-lg">{selectedTicketType.name}</h3>
                      </div>
                      <div className="text-right">
                        <p className="text-2xl font-bold text-primary">
                          ₹{ticketPrice.toLocaleString("en-IN")}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Quantity Selector */}
                  {showQuantityStepper ? (
                  <div className="bg-muted/50 rounded-xl p-5">
                    <Label className="text-base font-medium mb-4 block">Number of Tickets</Label>
                    <div className="flex items-center gap-4">
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-12 w-12 rounded-xl"
                        onClick={() => setQuantity(Math.max(1, quantity - 1))}
                        disabled={quantity <= 1}
                      >
                        <Minus className="w-5 h-5" />
                      </Button>
                      <span className="text-3xl font-bold w-16 text-center">{quantity}</span>
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-12 w-12 rounded-xl"
                        onClick={() => setQuantity(Math.min(maxQuantity, quantity + 1))}
                        disabled={quantity >= maxQuantity}
                      >
                        <Plus className="w-5 h-5" />
                      </Button>
                    </div>
                    <p className="text-sm text-muted-foreground mt-3">
                      {remainingParam > 0 && remainingParam < 10
                        ? `Only ${remainingParam} ticket${remainingParam === 1 ? "" : "s"} left for this type`
                        : "Maximum 10 tickets per booking"}
                    </p>
                  </div>
                  ) : (
                    <div className="bg-muted/50 rounded-xl p-5 flex items-center justify-between gap-4">
                      <p className="text-base font-medium">{quantity} {quantity === 1 ? "ticket" : "tickets"}</p>
                      <Button type="button" variant="ghost" size="sm" onClick={() => setEditingQuantity(true)}>
                        Change
                      </Button>
                    </div>
                  )}

                  {/* Date Selector */}
                  <div className="bg-muted/50 rounded-xl p-5">
                    <Label htmlFor="visitDate" className="text-base font-medium mb-4 block">
                      Select Visit Date
                    </Label>
                    <div className="relative max-w-sm">
                      <Calendar className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
                      <Input
                        id="visitDate"
                        type="date"
                        value={visitDate}
                        onChange={(e) => setVisitDate(e.target.value)}
                        min={visitDateRange(exhibition.startDate, exhibition.endDate).min}
                        max={visitDateRange(exhibition.startDate, exhibition.endDate).max}
                        className="h-14 pl-12 text-base rounded-xl"
                      />
                    </div>
                    {exhibition.endDate && (
                      <p className="text-sm text-muted-foreground mt-3 flex items-center gap-2">
                        <Clock className="w-4 h-4" />
                        Exhibition ends on {formatDate(exhibition.endDate)}
                      </p>
                    )}
                  </div>

                  <Button
                    size="lg"
                    className="w-full h-14 text-base"
                    onClick={handleNextStep}
                    disabled={!visitDate}
                  >
                    Continue to Details
                    <ChevronLeft className="w-5 h-5 ml-2 rotate-180" />
                  </Button>
                </CardContent>
              </Card>
            )}

            {/* Step 2: Details */}
            {step === "details" && (
              <Card className="border-0 shadow-lg">
                <CardHeader className="pb-2">
                  <CardTitle className="font-display text-xl">Your Details</CardTitle>
                  <p className="text-muted-foreground text-sm">Enter the details for ticket holder</p>
                </CardHeader>
                <CardContent className="space-y-6">
                  <div className="grid sm:grid-cols-2 gap-5">
                    <div>
                      <Label htmlFor="name" className="text-sm font-medium">Full Name</Label>
                      <div className="relative mt-2">
                        <User className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
                        <Input
                          id="name"
                          placeholder="Enter your full name"
                          value={userDetails.name}
                          onChange={(e) =>
                            setUserDetails({ ...userDetails, name: e.target.value })
                          }
                          className="h-14 pl-12 text-base rounded-xl"
                        />
                      </div>
                    </div>
                    <div>
                      <Label htmlFor="phone" className="text-sm font-medium">Phone Number</Label>
                      <div className="relative mt-2">
                        <Phone className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
                        <Input
                          id="phone"
                          type="tel"
                          placeholder="10-digit mobile number"
                          value={userDetails.phone}
                          onChange={(e) =>
                            setUserDetails({ ...userDetails, phone: e.target.value })
                          }
                          className="h-14 pl-12 text-base rounded-xl"
                        />
                      </div>
                    </div>
                  </div>

                  <div>
                    <Label htmlFor="email" className="text-sm font-medium">Email Address</Label>
                    <div className="relative mt-2">
                      <Mail className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
                      <Input
                        id="email"
                        type="email"
                        placeholder="your@email.com"
                        value={userDetails.email}
                        onChange={(e) =>
                          setUserDetails({ ...userDetails, email: e.target.value })
                        }
                        className="h-14 pl-12 text-base rounded-xl"
                      />
                    </div>
                    <p className="text-sm text-muted-foreground mt-2 flex items-center gap-2">
                      <Mail className="w-4 h-4" />
                      Tickets will be sent to this email
                    </p>
                  </div>

                  <div className="p-4 rounded-xl bg-muted/50 flex items-start gap-3">
                    <AlertCircle className="w-5 h-5 text-primary shrink-0 mt-0.5" />
                    <p className="text-sm text-muted-foreground">
                      Please ensure your details are correct. These will appear on your tickets
                      and cannot be changed later.
                    </p>
                  </div>

                  <Button
                    size="lg"
                    className="w-full h-14 text-base"
                    onClick={handleNextStep}
                    disabled={!userDetails.name || !userDetails.email || !userDetails.phone}
                  >
                    Continue to Payment
                    <ChevronLeft className="w-5 h-5 ml-2 rotate-180" />
                  </Button>
                </CardContent>
              </Card>
            )}

            {/* Step 3: Payment */}
            {step === "payment" && (
              <Card className="border-0 shadow-lg">
                <CardHeader className="pb-2">
                  <CardTitle className="font-display text-xl">Payment</CardTitle>
                  <p className="text-muted-foreground text-sm">
                    Complete your payment through our secure gateway
                  </p>
                </CardHeader>
                <CardContent className="space-y-6">
                  <div className="flex items-center gap-4 p-5 rounded-xl border-2 border-primary bg-primary/5">
                    <div className="w-12 h-12 rounded-xl bg-muted flex items-center justify-center">
                      <CreditCard className="w-6 h-6 text-primary" />
                    </div>
                    <div className="flex-1">
                      <p className="font-semibold">Payment Gateway</p>
                      <p className="text-sm text-muted-foreground">
                        UPI, cards, and net banking will appear here once the live payment gateway is configured.
                      </p>
                    </div>
                  </div>

                  <div className="p-4 rounded-xl bg-muted/50 flex items-center gap-3">
                    <Shield className="w-5 h-5 text-emerald" />
                    <p className="text-sm text-muted-foreground">
                      Your payment is 100% secure with 256-bit SSL encryption
                    </p>
                  </div>

                  {paymentFailed && (
                    <div className="p-4 rounded-xl bg-destructive/10 border border-destructive/20 flex items-center gap-3">
                      <AlertCircle className="w-5 h-5 text-destructive flex-shrink-0" />
                      <p className="text-sm text-destructive">
                        Your last payment attempt failed. No charge was confirmed — you can try again.
                      </p>
                    </div>
                  )}

                  <Button size="lg" className="w-full h-14 text-base" onClick={handleNextStep} disabled={isSubmitting}>
                    {isSubmitting ? "Processing..." : paymentFailed ? "Retry Payment" : `Pay ₹${total.toLocaleString("en-IN")}`}
                    <ChevronLeft className="w-5 h-5 ml-2 rotate-180" />
                  </Button>
                </CardContent>
              </Card>
            )}

            {/* Step 4: Confirmation */}
            {step === "confirmation" && (
              <Card className="border-0 shadow-lg text-center">
                <CardContent className="py-12 px-8">
                  <div className="w-24 h-24 rounded-full bg-emerald flex items-center justify-center mx-auto mb-6 animate-scale-in">
                    <Check className="w-12 h-12 text-emerald-foreground" />
                  </div>

                  <h2 className="font-display text-3xl text-foreground mb-2">
                    Booking confirmed! 🎉
                  </h2>
                  <p className="text-muted-foreground mb-8">
                    Your tickets have been sent to <span className="font-medium text-foreground">{userDetails.email}</span>
                  </p>

                  <div className="inline-block p-6 rounded-2xl bg-muted mb-8">
                    <p className="text-sm text-muted-foreground mb-2">Booking ID</p>
                    <p className="font-mono text-3xl font-bold text-foreground">{bookingId}</p>
                  </div>

                  {/* Ticket QR — a scannable image encoding only the opaque
                      ticket token, never your name/email/phone. */}
                  <div className="max-w-xs mx-auto mb-8">
                    <div className="aspect-square bg-card rounded-2xl border-2 border-dashed border-border flex flex-col items-center justify-center p-8">
                      {ticketQr?.qrImage ? (
                        <img src={ticketQr.qrImage} alt="Ticket QR code" className="w-48 h-48" />
                      ) : (
                        <QrCode className="w-32 h-32 text-muted-foreground mb-4 animate-pulse" />
                      )}
                      <p className="text-sm text-muted-foreground text-center mt-4">
                        Show this QR code at the entrance
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-4 justify-center">
                    <Button size="lg" className="gap-2" onClick={handleDownloadQr} disabled={!ticketQr?.qrImage}>
                      <Download className="w-5 h-5" />
                      Download Ticket QR
                    </Button>
                    {fullBookingId && (
                      <Button asChild variant="outline" size="lg">
                        <Link to={`/my-tickets/${fullBookingId}`}>View ticket</Link>
                      </Button>
                    )}
                    <Button variant="ghost" size="lg" onClick={() => navigate("/my-tickets")}>
                      My Tickets
                    </Button>
                  </div>

                  <Separator className="my-8" />

                  <div className="bg-muted/50 rounded-xl p-6 text-left">
                    <h4 className="font-semibold mb-4">Booking details</h4>
                    <div className="grid sm:grid-cols-2 gap-4 text-sm">
                      <div>
                        <p className="text-muted-foreground">Exhibition</p>
                        <p className="font-medium">{exhibition.name}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground">Visit Date</p>
                        <p className="font-medium">{formatDate(visitDate)}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground">Ticket Type</p>
                        <p className="font-medium">{selectedTicketType.name}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground">Quantity</p>
                        <p className="font-medium">{quantity} {quantity > 1 ? 'tickets' : 'ticket'}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground">Venue</p>
                        <p className="font-medium">{exhibition.venue}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground">Total Paid</p>
                        <p className="font-semibold text-primary">₹{total.toLocaleString("en-IN")}</p>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}
          </div>

          {/* Order Summary Sidebar */}
          {step !== "confirmation" && (
            <div className="lg:sticky lg:top-40 h-fit">
              <Card className="border-0 shadow-lg overflow-hidden">
                <div className="relative h-32 bg-muted">
                  {exhibition.coverImageUrl && (
                    <img
                      src={exhibition.coverImageUrl}
                      alt={exhibition.name}
                      className="w-full h-full object-cover"
                    />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-foreground/80 to-transparent" />
                  <div className="absolute bottom-0 left-0 right-0 p-4">
                    <h3 className="font-semibold text-background line-clamp-1">{exhibition.name}</h3>
                    <p className="text-background/70 text-sm flex items-center gap-2">
                      <MapPin className="w-3 h-3" />
                      {exhibition.venue}
                    </p>
                  </div>
                </div>
                <CardContent className="p-5 space-y-4">
                  <div className="space-y-3">
                    <div className="flex justify-between text-sm">
                      <span className="text-muted-foreground">{selectedTicketType.name} × {quantity}</span>
                      <span>₹{subtotal.toLocaleString("en-IN")}</span>
                    </div>
                    {platformFee > 0 && (
                      <div className="flex justify-between text-sm">
                        <span className="text-muted-foreground">Platform Fee</span>
                        <span>₹{platformFee.toLocaleString("en-IN")}</span>
                      </div>
                    )}
                    {processingFee > 0 && (
                      <div className="flex justify-between text-sm">
                        <span className="text-muted-foreground">Payment processing fee</span>
                        <span>₹{processingFee.toLocaleString("en-IN")}</span>
                      </div>
                    )}
                    {gst > 0 && (
                      <div className="flex justify-between text-sm">
                        <span className="text-muted-foreground">Tax</span>
                        <span>₹{gst.toLocaleString("en-IN")}</span>
                      </div>
                    )}
                  </div>

                  <Separator />

                  <div className="flex justify-between font-semibold text-lg">
                    <span>Total</span>
                    <span className="text-primary">₹{total.toLocaleString("en-IN")}</span>
                  </div>

                  {visitDate && (
                    <div className="p-3 rounded-lg bg-muted/50 flex items-center gap-3">
                      <Calendar className="w-5 h-5 text-primary" />
                      <div>
                        <p className="text-xs text-muted-foreground">Visit Date</p>
                        <p className="font-medium text-sm">{formatDate(visitDate)}</p>
                      </div>
                    </div>
                  )}

                  <div className="pt-2 space-y-2 text-xs text-muted-foreground">
                    <p className="flex items-center gap-2">
                      <Check className="w-3.5 h-3.5 text-emerald" />
                      Instant confirmation
                    </p>
                    <p className="flex items-center gap-2">
                      <Check className="w-3.5 h-3.5 text-emerald" />
                      Refunds follow the event's refund policy
                    </p>
                    <p className="flex items-center gap-2">
                      <Check className="w-3.5 h-3.5 text-emerald" />
                      Secure payment
                    </p>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}
        </div>
      </div>

      {gateway && (
        <PaymentGatewayDialog
          open={dialogOpen}
          onClose={() => setDialogOpen(false)}
          payment={gateway.payment}
          order={gateway.order}
          onSettled={handlePaymentSettled}
        />
      )}

      </main>
      <Footer />
    </div>
  );
};

export default BookingFlow;
