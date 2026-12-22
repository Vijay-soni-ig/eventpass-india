import { Link } from "react-router-dom";
import { MarketingHero } from "@/components/layout/MarketingHero";
import { Clock, CheckCircle2, XCircle, AlertCircle, ArrowRight, HelpCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import SeoHead from "@/components/SeoHead";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { usePublicCommission } from "@/hooks/usePublicCommission";
import { commissionShort, hasCommission } from "@/lib/commission";
import { LEGAL_LAST_UPDATED } from "@/lib/legalEntity";
import { useSiteContact } from "@/hooks/useSiteContact";
import { useSitePage } from "@/hooks/useSitePage";
import { LegalPage } from "@/components/legal/LegalPage";

/** The built-in Refund policy text. Platform > Site pages loads the same component, so both always show one text. */
export const RefundContent = () => {
  const contact = useSiteContact();
  const commission = usePublicCommission();
  // Kept to what the product actually does (3 Dec 2026): organizers set and
  // issue refunds for their own events; cancelling an event refunds every
  // paid order automatically, fees included.
  const refundableScenarios = [
    "The organizer cancels the event: every paid order is refunded automatically, fees included",
    "You were charged twice for the same booking",
    "You were charged but the booking did not go through",
    "Any case allowed by the event's own refund policy, shown on the event page before you pay",
  ];

  const nonRefundableScenarios = [
    "Cancellations outside the event's own refund policy",
    "Not attending (no-show) or arriving late",
    "The payment processing fee, when you cancel and the event still goes ahead (the payment gateway does not return it)",
    "Changes of mind, unless the event's policy allows them",
  ];

  const refundTimeline = [
    { step: "Request", time: "Any time", description: "Contact the organizer from the event page, or our support team, with your booking ID. We pass requests on to the organizer" },
    { step: "Review", time: "Organizer decides; we help if there is no reply", description: "The organizer checks the request against the event's refund policy" },
    { step: "Processing", time: "On approval", description: "The refund is sent through Razorpay to your original payment method. You get an email when it is sent" },
    { step: "Credit", time: "5-7 working days", description: "Depends on your bank or card issuer" },
  ];

  return (
    <div className="max-w-4xl mx-auto">
      <Card className="border-0 shadow-lg bg-primary/5 border-primary/20 mb-12">
        <CardContent className="p-8 text-center">
          <Clock className="w-12 h-12 text-primary mx-auto mb-4" />
          <h2 className="font-display text-2xl font-semibold mb-2">Each event sets its own refund policy</h2>
          <p className="text-muted-foreground text-lg">
            Organizers decide refunds for their events. You see the policy on the event page and at checkout, before you pay.
            If an event is cancelled, you always get a full refund automatically.
          </p>
        </CardContent>
      </Card>

      <div className="grid md:grid-cols-2 gap-8 mb-12">
        {/* Refundable */}
        <Card className="border-0 shadow-lg">
          <CardContent className="p-6">
            <div className="flex items-center gap-3 mb-6">
              <div className="w-10 h-10 rounded-lg bg-emerald/10 flex items-center justify-center">
                <CheckCircle2 className="w-5 h-5 text-emerald" />
              </div>
              <h3 className="font-display text-lg font-semibold">Full refund eligible</h3>
            </div>
            <ul className="space-y-3">
              {refundableScenarios.map((item, index) => (
                <li key={index} className="flex items-start gap-3">
                  <CheckCircle2 className="w-5 h-5 text-emerald shrink-0 mt-0.5" />
                  <span className="text-foreground">{item}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        {/* Non-Refundable */}
        <Card className="border-0 shadow-lg">
          <CardContent className="p-6">
            <div className="flex items-center gap-3 mb-6">
              <div className="w-10 h-10 rounded-lg bg-destructive/10 flex items-center justify-center">
                <XCircle className="w-5 h-5 text-destructive" />
              </div>
              <h3 className="font-display text-lg font-semibold">Not eligible for refund</h3>
            </div>
            <ul className="space-y-3">
              {nonRefundableScenarios.map((item, index) => (
                <li key={index} className="flex items-start gap-3">
                  <XCircle className="w-5 h-5 text-destructive shrink-0 mt-0.5" />
                  <span className="text-foreground">{item}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      {/* Refund Timeline */}
      <h2 className="section-title text-center mb-8">Refund timeline</h2>
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-12">
        {refundTimeline.map((item, index) => (
          <Card key={index} className="card-premium text-center">
            <CardContent className="p-5">
              <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center mx-auto mb-3">
                <span className="font-bold text-primary">{index + 1}</span>
              </div>
              <h4 className="font-semibold mb-1">{item.step}</h4>
              <p className="text-primary font-medium text-sm mb-1">{item.time}</p>
              <p className="text-muted-foreground text-sm">{item.description}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* How to Cancel */}
      <Card className="border-0 shadow-lg mb-12">
        <CardContent className="p-8">
          <h2 className="font-display text-xl font-semibold mb-6">How to ask for a refund</h2>
          <ol className="space-y-4">
            <li className="flex gap-4">
              <span className="w-8 h-8 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-semibold shrink-0">1</span>
              <div>
                <p className="font-medium">Find your booking</p>
                <p className="text-sm text-muted-foreground">Sign in and open My Tickets, or your stall booking, to get the booking ID</p>
              </div>
            </li>
            <li className="flex gap-4">
              <span className="w-8 h-8 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-semibold shrink-0">2</span>
              <div>
                <p className="font-medium">Check the event&apos;s refund policy</p>
                <p className="text-sm text-muted-foreground">It is on the event page and was shown at checkout</p>
              </div>
            </li>
            <li className="flex gap-4">
              <span className="w-8 h-8 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-semibold shrink-0">3</span>
              <div>
                <p className="font-medium">Contact the organizer or our support team</p>
                <p className="text-sm text-muted-foreground">Send your booking ID and the reason for the refund</p>
              </div>
            </li>
            <li className="flex gap-4">
              <span className="w-8 h-8 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-semibold shrink-0">4</span>
              <div>
                <p className="font-medium">Receive confirmation</p>
                <p className="text-sm text-muted-foreground">You get an email once the refund is approved and sent</p>
              </div>
            </li>
          </ol>
        </CardContent>
      </Card>

      {/* Important Notes */}
      <Card className="border-0 shadow-lg bg-muted/50">
        <CardContent className="p-6">
          <div className="flex items-start gap-4">
            <AlertCircle className="w-6 h-6 text-primary shrink-0" />
            <div>
              <h3 className="font-semibold mb-2">Important notes</h3>
              <ul className="space-y-2 text-sm text-muted-foreground">
                <li>• Refunds go to the original payment method only, in Indian rupees, for the amount you paid</li>
                <li>• Bank times vary: UPI is usually fastest, cards can take up to 7 working days after the refund is sent</li>
                <li>• If an event is cancelled by the organizer on ExhibitTix, refunds for all paid orders start automatically. You do not need to ask. Tickets already checked in, and free tickets, are not refunded because nothing was paid or the entry was used</li>
                <li>• Exhibitor stall bookings follow the stall refund terms shown before booking. If you pay for a stall and the payment fails, the stall is released and any amount debited is returned by your bank or Razorpay</li>
                <li>• Organizer plan fees paid to ExhibitTix: ask support within 7 days of buying if you paid twice, were charged by mistake, or the plan was not activated. ExhibitTix reviews each request and, if approved, refunds the full amount to the original payment method. Plans already used for a live event are not refunded</li>
                <li>• Homepage banner fees are refunded in full if we do not show the banner, as decided by our team</li>
                <li>• Featured listing fees are refunded in full automatically if your payment arrives but the listing cannot start, for example because it is already featured or the event is no longer public. For anything else, ask support and our team will decide</li>
                <li>• {hasCommission(commission) ? `ExhibitTix charges a ${commissionShort(commission)} platform fee on paid orders.` : "ExhibitTix does not charge any booking fee or commission on tickets or stalls, so there is no ExhibitTix fee to refund."} The payment gateway fee is shown as its own line at checkout</li>
                <li>• If an event is postponed, your ticket stays valid for the new date; contact the organizer if the new date does not work for you</li>
                <li>• Disputed or charged-back payments are handled with Razorpay and your bank, and we may share the order details needed</li>
                <li>• Not satisfied? Write to our <Link to="/grievance" className="text-primary underline">Grievance Officer</Link>. {contact.supportEmail && <>Support: {contact.supportEmail}.</>}</li>
              </ul>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};

const RefundPolicy = () => {
  const custom = useSitePage("refund-policy");
  if (custom.data?.body) {
    return (
      <LegalPage slug="refund-policy" title="Refund and cancellation policy" seoTitle="Refund & Cancellation Policy | ExhibitTix" description="How refunds and cancellations work for tickets and stall bookings on ExhibitTix." canonicalUrl="/refund-policy" />
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <SeoHead title="Refund & Cancellation Policy | ExhibitTix" description="How refunds and cancellations work for tickets and stall bookings on ExhibitTix." canonicalUrl="/refund-policy" />
      <Header />
      <main>

      {/* Hero Section */}
      <MarketingHero eyebrow="Policies" title="Refund and cancellation policy" description={`Each event sets its own refund policy. Here is what always applies, and how to ask for a refund. Last updated: ${LEGAL_LAST_UPDATED}`} />

      {/* Quick Overview */}
      <section className="section-padding">
        <div className="container mx-auto">
          <RefundContent />
        </div>
      </section>

      {/* Need Help */}
      <section className="section-padding bg-muted/30">
        <div className="container mx-auto text-center">
          <HelpCircle className="w-12 h-12 text-primary mx-auto mb-4" />
          <h2 className="section-title mb-4">Need help with refund?</h2>
          <p className="text-muted-foreground mb-8 max-w-xl mx-auto">
            Our support team is available to help you with any refund-related queries.
          </p>
          <div className="flex flex-wrap justify-center gap-4">
            <Button asChild size="lg" className="gap-2">
              <Link to="/contact">
                Contact Support
                <ArrowRight className="w-4 h-4" />
              </Link>
            </Button>
            <Button asChild variant="outline" size="lg">
              <Link to="/help">
                View Help Center
              </Link>
            </Button>
          </div>
        </div>
      </section>

      </main>
      <Footer />
    </div>
  );
};

export default RefundPolicy;
