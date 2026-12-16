import { StackTable } from "@/components/ui/stack-table";
import { Check, ArrowRight, Building2, HelpCircle, ReceiptText, ShieldCheck, Sparkles } from "lucide-react";
import { Link } from "react-router-dom";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import SeoHead from "@/components/SeoHead";
import StructuredData from "@/components/StructuredData";
import { buildFaqJsonLd } from "@/lib/faqSchema";
import { EXAMPLE_EVENT, exampleSales, pricingExampleRows } from "@/lib/pricingExample";
import { commissionLabel, commissionShort, estimatedFee, feePayerText, hasCommission, type CommissionInput } from "@/lib/commission";
import { PLAN_CATALOGUE, plansFor, type CataloguePlanInfo, type PlanAudience, type PlanCode } from "@/lib/planCatalogue";
import { addOnsFromRates, annualOfferText, foundingOfferText, withLivePlans } from "@/lib/livePlans";
import { usePublicPlans } from "@/hooks/usePublicPlans";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const rupees = (value: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(value);

// Price list v2, approved 13 Dec 2026 (see src/lib/planCatalogue.ts). ExhibitTix
// takes no commission on tickets or stalls on any plan: buyers pay the
// organizer, and the only per-order cost is the payment gateway's processing
// fee, which the organizer can pass to the buyer. No GST is added to plan
// prices until ExhibitTix is GST-registered.
const PLAN_HREF: Record<PlanCode, { cta: string; href: string }> = {
  free: { cta: "Start free", href: "/auth?tab=signup&as=organizer" },
  events_monthly: { cta: "Start with Events", href: "/auth?tab=signup&as=organizer" },
  events_yearly: { cta: "Start with Events", href: "/auth?tab=signup&as=organizer" },
  basic: { cta: "Get started", href: "/auth?tab=signup&as=organizer" },
  starter: { cta: "Get started", href: "/auth?tab=signup&as=organizer" },
  growth: { cta: "Book a demo", href: "/organizer-demo" },
  growth_annual: { cta: "Talk to sales", href: "/organizer-demo" },
  enterprise: { cta: "Talk to sales", href: "/organizer-demo" },
};

const AUDIENCES: Array<{ value: PlanAudience; label: string; intro: string }> = [
  { value: "exhibitions", label: "I run exhibitions", intro: "Trade shows, expos and fairs with stalls, a floor plan and exhibitors." },
  { value: "events", label: "I run events", intro: "Conferences, seminars, workshops, meetups, classes and shows. No stalls needed." },
];

function PlanCard({ plan, audience, commission }: { plan: CataloguePlanInfo; audience: PlanAudience; commission: CommissionInput }) {
  const featured = plan.featured === audience;
  const action = PLAN_HREF[plan.code];
  return (
    <Card className={"relative flex h-full flex-col border-border " + (featured ? "border-primary/50 shadow-xl shadow-primary/10" : "shadow-sm")}>
      {featured && (
        <div className="absolute right-4 top-4">
          <Badge className="bg-primary text-primary-foreground">Recommended</Badge>
        </div>
      )}
      <CardHeader className="pb-4">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">{plan.size} · {plan.eyebrow}</p>
        <CardTitle as="h3" className="mt-2 text-xl">{plan.name}</CardTitle>
        <p className="mt-2 min-h-12 text-sm leading-6 text-muted-foreground">{plan.description}</p>
        <div className="mt-5">
          <span className="text-3xl font-bold tracking-tight">{plan.price}</span>
          <span className="ml-1 text-sm text-muted-foreground">{plan.cadence}</span>
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col">
        <Button asChild className="w-full gap-2" variant={featured ? "default" : "outline"}>
          <Link to={action.href} aria-label={`${action.cta}: ${plan.name}`}>
            {action.cta}
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </Button>
        <div className="mt-6 rounded-xl bg-muted/50 p-4">
          <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Includes</div>
          <div className="mt-2 text-sm font-semibold">{plan.limits}</div>
          <div className="mt-1 text-xs text-muted-foreground">{hasCommission(commission) ? `${commissionShort(commission)} platform fee on paid orders` : `0% commission on tickets${plan.exhibitions ? " and stalls" : ""}`}</div>
        </div>
        <ul className="mt-6 space-y-3">
          {plan.features.map((feature) => (
            <li key={feature} className="flex gap-2.5 text-sm leading-5">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <span>{feature}</span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

/** Attendee numbers per event as first written, used until the live plans load. */
const WRITTEN_ATTENDEES: Partial<Record<PlanCode, number>> = { events_monthly: 500, events_yearly: 500, basic: 1000, starter: 3000 };

const buildFaqs = (price: (code: PlanCode) => string, attendees: (code: PlanCode) => string, launchAnswer: string, commissionAnswer: string) => [
  {
    q: "Does ExhibitTix take a commission on tickets or stalls?",
    a: commissionAnswer,
  },
  {
    q: "I don't run exhibitions. Which plan is for me?",
    a: `If you run conferences, seminars, workshops, meetups, classes or shows, choose Events Monthly (${price("events_monthly")} a month) or Events Yearly (${price("events_yearly")} a year) for as many events as you like with up to ${attendees("events_monthly")} attendees each. For one bigger conference, Basic (${price("basic")} for up to ${attendees("basic")} attendees) or Starter (${price("starter")} for up to ${attendees("starter")}) may suit you better.`,
  },
  {
    q: "What is the payment processing fee?",
    a: "The payment gateway charges about 2.36% (2% plus GST) on each paid order. You choose, separately for visitor tickets and exhibitor stalls, whether you absorb it or the buyer pays it. If the buyer pays, checkout shows it as its own line and you receive the full price. Buyers who pay you directly by UPI pay no processing fee.",
  },
  {
    q: "Do visitors or exhibitors pay ExhibitTix anything?",
    a: "No. Free tickets and registrations are always free. On paid orders, buyers pay your price plus, if you choose, the processing fee. There are no hidden booking fees.",
  },
  {
    q: "Is GST added to plan prices?",
    a: "Plan prices are shown as charged. If GST becomes applicable to ExhibitTix, it will be shown separately on your invoice before you pay.",
  },
  {
    q: "What counts as one event, and what are attendees?",
    a: "One event of up to 7 days. A per-event plan (Basic, Starter, Growth) covers that event for 12 months from purchase. Attendees are the tickets and registrations for one event, paid or free. If you need more mid-event, you can upgrade and what you already paid is credited.",
  },
  {
    q: "How do the Events plans renew?",
    a: "Events Monthly covers one month and Events Yearly covers one year from purchase. You can renew from 7 days before the end, and the new period starts when the current one ends, so you never lose a day.",
  },
  {
    q: "Is there a launch offer?",
    a: launchAnswer,
  },
];

const Pricing = () => {
  // Prices, limits and add-on rates come from the server; the written list is the fallback.
  const { data: live } = usePublicPlans();
  const catalogue = withLivePlans(PLAN_CATALOGUE, live);
  const addOns = addOnsFromRates(live);
  // Prices and attendee numbers quoted in running text and highlights follow the same live plans as the cards.
  const price = (code: PlanCode) => catalogue.find((p) => p.code === code)?.price ?? "";
  const attendees = (code: PlanCode) => {
    const fromServer = live?.plans.find((p) => p.code === code)?.attendeePerEventLimit;
    return (fromServer ?? WRITTEN_ATTENDEES[code] ?? 0).toLocaleString("en-IN");
  };
  const launchAnswer = [foundingOfferText(live?.launchOffers, "founding organizers"), annualOfferText(live?.launchOffers)].filter(Boolean).join(" ") || "There is no launch offer running right now.";
  const commission = live?.commission ?? null;
  const commissionAnswer = hasCommission(commission)
    ? `Yes, a small one: ${commissionShort(commission)} on paid ticket and stall orders, ${feePayerText(commission)}. Free tickets and registrations are always free, and your plan is priced separately.`
    : "No. On every plan, including Free, ExhibitTix takes 0% of your ticket and stall sales. You only pay for your plan.";
  const livePrice = (code: PlanCode) => live?.plans.find((p) => p.code === code)?.price;
  const faqs = buildFaqs(price, attendees, launchAnswer, commissionAnswer);
  const faqJsonLd = buildFaqJsonLd(faqs.map((f) => ({ question: f.q, answer: f.a })));
  return (
    <div className="min-h-screen bg-background">
      {faqJsonLd && <StructuredData id="faq-page" data={faqJsonLd} />}
      <SeoHead title="ExhibitTix Pricing | Exhibition & Event Management Software" description={`Plans for exhibitions and events of every size: free to start, events from ${price("events_monthly")} a month, exhibitions from ${price("basic")} per event.${hasCommission(commission) ? "" : " 0% commission on ticket and stall sales."}`} canonicalUrl="/pricing" />
      <Header />

      <main>
        <section className="relative overflow-hidden bg-brand-navy-deep text-white">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_75%_20%,hsl(var(--primary)/0.18),transparent_35%)]" aria-hidden="true" />
          <div className="container relative mx-auto px-4 py-16 text-center md:py-20">
            <Badge className="border-accent/30 bg-accent/10 text-accent">
              ORGANIZER-FIRST PRICING
            </Badge>
            <h1 className="mx-auto mt-5 max-w-4xl text-4xl font-semibold tracking-tight md:text-6xl">
              Pricing that scales with your event business.
            </h1>
            <p className="mx-auto mt-5 max-w-2xl text-base leading-7 text-white/65 md:text-lg">
              Plans for small, medium and large organizers, whether you run exhibitions or events. Start free, pay per event or by the month. {hasCommission(commission) ? `A ${commissionShort(commission)} platform fee applies to paid ticket and stall orders.` : "ExhibitTix never takes a cut of your ticket or stall sales."}
            </p>

            <div className="mx-auto mt-8 flex max-w-2xl flex-wrap items-center justify-center gap-3 text-sm text-white/70">
              {[commissionLabel(commission), "Free plan", `Events from ${price("events_monthly")} a month`, `Exhibitions from ${price("basic")} per event`].map((item) => (
                <span key={item} className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-2">
                  <Check className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                  {item}
                </span>
              ))}
            </div>
          </div>
        </section>

        <section className="container mx-auto px-4 py-12 md:py-16">
          <Tabs defaultValue="exhibitions" className="w-full">
            <div className="flex flex-col items-center gap-3 text-center">
              <h2 className="text-2xl font-semibold tracking-tight">Choose the plans that fit how you work</h2>
              <TabsList aria-label="What do you organize?" className="h-auto p-1">
                {AUDIENCES.map((a) => (
                  <TabsTrigger key={a.value} value={a.value} className="px-4 py-2 text-sm">{a.label}</TabsTrigger>
                ))}
              </TabsList>
            </div>
            {AUDIENCES.map((a) => (
              <TabsContent key={a.value} value={a.value} className="mt-6">
                <p className="mb-6 text-center text-sm text-muted-foreground">{a.intro}</p>
                <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
                  {plansFor(a.value, catalogue).map((plan) => <PlanCard key={plan.code} plan={plan} audience={a.value} commission={commission} />)}
                </div>
              </TabsContent>
            ))}
          </Tabs>

          <div className="mt-8 overflow-x-auto rounded-2xl border border-border bg-card">
            <StackTable className="w-full text-left text-sm sm:min-w-[720px]">
              <caption className="sr-only">All ExhibitTix plans compared</caption>
              <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-5 py-4 font-semibold">Plan</th>
                  <th className="px-5 py-4 font-semibold">Size</th>
                  <th className="px-5 py-4 font-semibold">Software price</th>
                  <th className="px-5 py-4 font-semibold">Includes</th>
                  <th className="px-5 py-4 font-semibold">Commission</th>
                  <th className="px-5 py-4 font-semibold">Best fit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {catalogue.map((plan) => (
                  <tr key={plan.code}>
                    <td className="px-5 py-4 font-semibold">{plan.name}</td>
                    <td className="px-5 py-4">{plan.size}</td>
                    <td className="px-5 py-4">{plan.price} <span className="text-muted-foreground">{plan.cadence}</span></td>
                    <td className="px-5 py-4">{plan.limits}</td>
                    <td className="px-5 py-4">{commissionShort(commission)}</td>
                    <td className="px-5 py-4 text-muted-foreground">{plan.eyebrow}</td>
                  </tr>
                ))}
              </tbody>
            </StackTable>
          </div>
        </section>

        <section className="border-y border-border bg-muted/30" aria-labelledby="addons-heading">
          <div className="container mx-auto px-4 py-12 md:py-16">
            <div className="mx-auto max-w-3xl text-center">
              <h2 id="addons-heading" className="text-3xl font-semibold tracking-tight">Need a little more?</h2>
              <p className="mt-3 text-muted-foreground">Add capacity to one event instead of moving to a bigger plan. One-time, for that event only.</p>
            </div>
            <div className="mx-auto mt-8 grid max-w-5xl gap-4 md:grid-cols-2">
              {addOns.map((addOn) => (
                <div key={addOn.name} className="rounded-2xl border border-border bg-card p-6">
                  <h3 className="text-base font-semibold">{addOn.name}</h3>
                  <dl className="mt-3 space-y-2 text-sm">
                    {addOn.prices.map(([plan, price]) => (
                      <div key={plan} className="flex justify-between gap-4">
                        <dt className="text-muted-foreground">{plan}</dt>
                        <dd className="text-right font-medium">{price}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ))}
            </div>
            <p className="mx-auto mt-5 max-w-3xl text-center text-xs leading-5 text-muted-foreground">
              Buy add-ons any time from Plan &amp; billing in your dashboard. Your limits rise as soon as the payment is confirmed. What you pay for an add-on counts toward an upgrade bought within 14 days.
            </p>
          </div>
        </section>

        <section className="container mx-auto px-4 py-12 md:py-16" aria-labelledby="conference-example-heading">
          <div className="mx-auto max-w-3xl text-center">
            <h2 id="conference-example-heading" className="text-3xl font-semibold tracking-tight">{hasCommission(commission) ? "What you pay, compared" : "Cheaper than a cut of every ticket"}</h2>
            <p className="mt-3 text-muted-foreground">A conference of 1,000 people that sells {rupees(500000)} of tickets.</p>
          </div>
          <div className="mx-auto mt-8 grid max-w-4xl gap-4 md:grid-cols-3">
            {[
              { label: "Ticketing app at 3.75%", fee: 18750 },
              { label: "Ticketing app at 5%", fee: 25000 },
              { label: hasCommission(commission) ? `ExhibitTix Basic + ${commissionShort(commission)} platform fee` : "ExhibitTix Basic", fee: (livePrice("basic") ?? 4999) + (hasCommission(commission) && commission.paidBy === "organizer" ? estimatedFee(commission, 500000, 1000) : 0) },
            ].map((row, index, rows) => {
              const isExhibitTix = index === rows.length - 1;
              return (
                <div key={row.label} className={isExhibitTix ? "rounded-2xl border-2 border-primary bg-card p-6" : "rounded-2xl border border-border bg-card p-6"}>
                  <h3 className="text-sm font-semibold text-muted-foreground">{row.label}</h3>
                  <p className="mt-4 text-xs uppercase tracking-wide text-muted-foreground">You pay the platform</p>
                  <p className={isExhibitTix ? "text-2xl font-semibold text-primary" : "text-2xl font-semibold"}>{rupees(row.fee)}</p>
                </div>
              );
            })}
          </div>
          <p className="mx-auto mt-5 max-w-3xl text-center text-xs leading-5 text-muted-foreground">
            An illustration, not a quote: other platforms set their own rates, and some add GST on top. Payment gateway fees apply on every platform, so they are left out.
          </p>
        </section>

        <section className="container mx-auto px-4 py-12 md:py-16" aria-labelledby="pricing-example-heading">
          <div className="mx-auto max-w-3xl text-center">
            <h2 id="pricing-example-heading" className="text-3xl font-semibold tracking-tight">What you keep</h2>
            <p className="mt-3 text-muted-foreground">
              An exhibition with {EXAMPLE_EVENT.tickets.toLocaleString("en-IN")} tickets at {rupees(EXAMPLE_EVENT.ticketPrice)} and {EXAMPLE_EVENT.stalls} stalls at {rupees(EXAMPLE_EVENT.stallPrice)} sells {rupees(exampleSales())} in all.
            </p>
          </div>
          <div className="mx-auto mt-8 grid max-w-4xl gap-4 md:grid-cols-3">
            {pricingExampleRows(EXAMPLE_EVENT, { starterPlanPrice: livePrice("starter"), commission }).map((row, index, rows) => {
              const isExhibitTix = index === rows.length - 1;
              return (
                <div key={row.label} className={isExhibitTix ? "rounded-2xl border-2 border-primary bg-card p-6" : "rounded-2xl border border-border bg-card p-6"}>
                  <h3 className="text-sm font-semibold text-muted-foreground">{row.label}</h3>
                  <p className="mt-4 text-xs uppercase tracking-wide text-muted-foreground">Fee to the platform</p>
                  <p className="text-2xl font-semibold">{rupees(row.fee)}</p>
                  <p className="mt-3 text-xs uppercase tracking-wide text-muted-foreground">You keep</p>
                  <p className={isExhibitTix ? "text-2xl font-semibold text-primary" : "text-2xl font-semibold"}>{rupees(row.kept)}</p>
                </div>
              );
            })}
          </div>
          <p className="mx-auto mt-5 max-w-3xl text-center text-xs leading-5 text-muted-foreground">
            An illustration, not a quote: other platforms set their own rates. Payment gateway processing fees apply on every platform, so they are left out of all three. The example fits the Starter plan (up to 3,000 attendees and 150 stalls).
          </p>
        </section>

        <section className="border-y border-border bg-muted/30">
          <div className="container mx-auto grid gap-5 px-4 py-12 md:grid-cols-3 md:py-14">
            {[
              [Building2, "One organizer platform", "Events, venues, exhibitors, visitors, tickets, check-in, leads and analytics in one operating workflow."],
              [ReceiptText, "Fees shown on their own line", "Ticket price, GST and the payment processing fee appear separately at checkout, so buyers see exactly what they pay."],
              [ShieldCheck, "Server-authoritative pricing", "Payment calculations use the configured pricing version rather than trusting values supplied by the browser."],
            ].map(([Icon, title, description]) => (
              <div key={title as string} className="rounded-2xl border border-border bg-card p-6">
                <Icon className="h-5 w-5 text-primary" aria-hidden="true" />
                <h2 className="mt-4 text-base font-semibold">{title as string}</h2>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">{description as string}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="container mx-auto px-4 py-14 md:py-16">
          <div className="mx-auto max-w-3xl">
            <div className="text-center">
              <HelpCircle className="mx-auto h-5 w-5 text-primary" aria-hidden="true" />
              <h2 className="mt-3 text-3xl font-semibold tracking-tight">Pricing questions</h2>
              <p className="mt-3 text-muted-foreground">What you pay, what your buyers pay, and what ExhibitTix never charges.</p>
            </div>

            <Accordion type="single" collapsible className="mt-8">
              {faqs.map((faq, index) => (
                <AccordionItem key={faq.q} value={String(index)}>
                  <AccordionTrigger className="text-left">{faq.q}</AccordionTrigger>
                  <AccordionContent className="leading-7 text-muted-foreground">{faq.a}</AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </div>
        </section>

        <section className="bg-brand-navy-deep text-white">
          <div className="container mx-auto px-4 py-14 text-center md:py-16">
            <Sparkles className="mx-auto h-6 w-6 text-primary" aria-hidden="true" />
            <h2 className="mt-4 text-3xl font-semibold tracking-tight">Ready to plan your next event?</h2>
            <p className="mx-auto mt-3 max-w-xl text-sm leading-6 text-white/60">
              See the organizer workflow in context and discuss which commercial model fits your event portfolio.
            </p>
            <Button asChild size="lg" className="mt-7 gap-2">
              <Link to="/organizer-demo">
                Book an Organizer Demo
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
};

export default Pricing;
