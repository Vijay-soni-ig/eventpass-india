import { useState } from "react";
import { Link } from "react-router-dom";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import SeoHead from "@/components/SeoHead";
import StructuredData from "@/components/StructuredData";
import { ComparePlans } from "@/components/pricing/ComparePlans";
import { PlanCard } from "@/components/pricing/PlanCard";
import { Button } from "@/components/ui/button";
import { FaqList } from "@/components/ui/faq-list";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAuth } from "@/hooks/useAuth";
import { usePublicPlans } from "@/hooks/usePublicPlans";
import { planPagePath, rememberChosenPlan } from "@/lib/chosenPlan";
import { commissionShort, feePayerText, hasCommission } from "@/lib/commission";
import { buildFaqJsonLd } from "@/lib/faqSchema";
import { annualOfferText, foundingOfferText } from "@/lib/livePlans";
import { isPlanCode, planCadence, planPrice, plansFor, plansOnSale, recommendedIn, type LivePlan, type PlanAudience } from "@/lib/planCatalogue";

// The two switches. Exhibitions first: they are what most organizers here run.
const AUDIENCES: Array<{ value: PlanAudience; label: string }> = [
  { value: "exhibitions", label: "Exhibitions" },
  { value: "events", label: "Events without stalls" },
];

/** Too big for most visitors, so they sit in one quiet row under the cards. */
const BIG_PLANS = new Set(["growth_annual", "enterprise"]);

/** "Start free", "Choose Basic", or "Talk to us" for the one plan that is priced by agreement. */
function PlanButton({ plan, filled = false, className }: { plan: LivePlan; filled?: boolean; className?: string }) {
  const { user } = useAuth();
  const isOrganizer = (user?.roles?.organizer.length ?? 0) > 0;
  const variant = filled ? "default" : "outline";
  if (plan.code === "enterprise") {
    return <Button asChild variant={variant} className={className}><Link to="/organizer-demo" aria-label={`Talk to us about ${plan.name}`}>Talk to us</Link></Button>;
  }
  const target = plan.code === "free" ? null : planPagePath(plan.code);
  const signUp = `/auth?tab=signup&as=organizer${target ? `&redirect=${encodeURIComponent(target)}` : ""}`;
  return (
    <Button asChild variant={variant} className={className}>
      <Link to={isOrganizer ? target ?? "/organizer" : signUp} onClick={() => isPlanCode(plan.code) && !isOrganizer && rememberChosenPlan(plan.code)}>
        {plan.code === "free" ? "Start free" : `Choose ${plan.name}`}
      </Link>
    </Button>
  );
}

function AudiencePlans({ audience, plans }: { audience: PlanAudience; plans: LivePlan[] }) {
  const shown = plansFor(audience, plans);
  const recommended = recommendedIn(shown, audience);
  const [yearly, setYearly] = useState(false);
  const month = shown.find((p) => p.code === "events_monthly");
  const year = shown.find((p) => p.code === "events_yearly");
  // One card for the Events plan, with the month or the year chosen inside it.
  const eventsPlan = month && year ? (yearly ? year : month) : month ?? year;
  const cards = shown.filter((p) => !BIG_PLANS.has(p.code) && (p.exhibitions || p === eventsPlan));
  const big = shown.filter((p) => BIG_PLANS.has(p.code));
  const isRecommended = (p: LivePlan) => p.code === recommended || (p === eventsPlan && recommended !== null && [month?.code, year?.code].includes(recommended));
  const freeMonths = month && year && month.price > 0 ? Math.round((month.price * 12 - year.price) / month.price) : 0;
  return (
    <>
      <div className="grid gap-3 md:grid-cols-2 md:gap-4 xl:grid-cols-4">
        {cards.map((plan) => (
          <PlanCard
            key={plan === eventsPlan ? "events" : plan.code}
            plan={plan}
            recommended={isRecommended(plan)}
            choice={plan === eventsPlan && month && year ? (
              <div className="mt-3">
                <ToggleGroup type="single" value={yearly ? "year" : "month"} onValueChange={(value) => value && setYearly(value === "year")} aria-label="Pay by" className="justify-start">
                  <ToggleGroupItem value="month" size="sm" variant="outline" className="min-h-11 md:min-h-9">Monthly</ToggleGroupItem>
                  <ToggleGroupItem value="year" size="sm" variant="outline" className="min-h-11 md:min-h-9">Yearly{freeMonths > 0 ? `, ${freeMonths} ${freeMonths === 1 ? "month" : "months"} free` : ""}</ToggleGroupItem>
                </ToggleGroup>
              </div>
            ) : undefined}
            action={<PlanButton plan={plan} filled={isRecommended(plan)} className="w-full" />}
          />
        ))}
      </div>

      {big.length > 0 && (
        <div className="mt-3 grid divide-y divide-border rounded-xl border border-border bg-card md:mt-4 md:auto-cols-fr md:grid-flow-col md:divide-x md:divide-y-0">
          {big.map((plan) => (
            <div key={plan.code} className="flex items-center justify-between gap-4 p-4 md:p-5">
              <div className="min-w-0">
                <h3 className="font-semibold">{plan.name}</h3>
                <p className="text-sm text-muted-foreground">{plan.tagline}</p>
                <p className="text-sm"><span className="font-semibold">{planPrice(plan)}</span> <span className="text-muted-foreground">{planCadence(plan)}</span></p>
              </div>
              <PlanButton plan={plan} className="shrink-0" />
            </div>
          ))}
        </div>
      )}

      <h2 className="mt-10 mb-3 font-display text-2xl font-semibold tracking-tight md:mt-12">Compare the plans</h2>
      <ComparePlans key={eventsPlan?.code} plans={cards} first={cards[1]?.code} second={cards[2]?.code} />
    </>
  );
}

const LAUNCH_QUESTION = "How does the launch offer work?";

const Pricing = () => {
  // Every name, price, limit and word comes from the plans a platform admin edits; the written list is the fallback.
  const { data: live } = usePublicPlans();
  const plans = plansOnSale(live);
  const commission = live?.commission ?? null;
  const founding = foundingOfferText(live?.launchOffers, plans);
  const annual = annualOfferText(live?.launchOffers, plans);
  const launch = founding ?? annual;

  const faqs = [
    {
      question: "Do you take a commission on tickets or stalls?",
      answer: hasCommission(commission)
        ? `Yes, a small one: ${commissionShort(commission)} on paid ticket and stall orders, ${feePayerText(commission)}. Free tickets and registrations are always free.`
        : "No. On every plan, including the free one, you keep all of your ticket and stall sales. You only pay for your plan.",
    },
    {
      question: "What is the payment gateway charge?",
      answer: "The payment gateway takes about 2.36% (2% plus GST) of each online payment. You choose, separately for tickets and stalls, whether you pay it or the buyer does. Buyers who pay you directly by UPI pay no charge.",
    },
    {
      question: "Is GST added to the prices?",
      answer: "The price you see is the price you pay. If GST becomes applicable to ExhibitTix, it will be shown separately before you pay.",
    },
    {
      question: "What counts as one event?",
      answer: "One event of up to 7 days. A plan priced per event covers it for 12 months from the day you buy. Attendees are the tickets and registrations for that event, paid or free.",
    },
    {
      question: "Can I change my plan later?",
      answer: "Yes. Move to a bigger plan any time from Plan & billing. If only one thing runs out, such as stalls or team seats, you can add just that, and what you paid for it in the last 14 days comes off a bigger plan. Nothing renews by itself.",
    },
    ...(launch ? [{ question: LAUNCH_QUESTION, answer: `${[founding, annual].filter(Boolean).join(" ")} You see your price in Plan & billing before you pay.` }] : []),
  ];
  const faqJsonLd = buildFaqJsonLd(faqs);
  const [openFaq, setOpenFaq] = useState("");
  const showLaunchFaq = () => {
    setOpenFaq(`faq-${faqs.findIndex((faq) => faq.question === LAUNCH_QUESTION)}`);
    document.getElementById("faqs")?.scrollIntoView({ block: "start" });
  };

  const priceOf = (code: string) => {
    const plan = plans.find((p) => p.code === code);
    return plan ? `${planPrice(plan)} ${planCadence(plan)}` : null;
  };
  const from = [priceOf("events_monthly") && `events from ${priceOf("events_monthly")}`, priceOf("basic") && `exhibitions from ${priceOf("basic")}`].filter(Boolean).join(", ");

  return (
    <div className="min-h-screen bg-background">
      {faqJsonLd && <StructuredData id="faq-page" data={faqJsonLd} />}
      <SeoHead title="ExhibitTix Pricing | Exhibition & Event Management Software" description={`Free to start${from ? `, ${from}` : ""}.${hasCommission(commission) ? "" : " 0% commission on ticket and stall sales."}`} canonicalUrl="/pricing" />
      <Header />

      <main className="container mx-auto px-4 pb-12 pt-8 md:pb-12 md:pt-10">
        <Tabs defaultValue="exhibitions">
          <div className="text-center">
            <h1 className="font-display text-3xl font-bold tracking-tight md:text-5xl">Simple prices.{!hasCommission(commission) && <> <br className="md:hidden" />0% commission.</>}</h1>
            <p className="mx-auto mt-3 max-w-xl text-muted-foreground">
              {hasCommission(commission) ? `Pay for the event. A ${commissionShort(commission)} platform fee applies to paid ticket and stall orders.` : "Pay for the event, keep every rupee of your ticket and stall sales."}
            </p>
            <TabsList aria-label="What do you run?" className="mt-5 h-auto md:h-auto">
              {AUDIENCES.map((a) => <TabsTrigger key={a.value} value={a.value} className="min-h-11 px-4 md:min-h-10">{a.label}</TabsTrigger>)}
            </TabsList>
          </div>

          {launch && (
            <p className="mt-5 rounded-xl border border-primary/25 bg-primary/5 px-4 py-3 text-sm md:mt-6">
              <span className="font-semibold">Launch offer:</span> {launch}{" "}
              <button type="button" onClick={showLaunchFaq} className="font-medium text-primary underline-offset-2 hover:underline">How it works</button>
            </p>
          )}

          {AUDIENCES.map((a) => (
            <TabsContent key={a.value} value={a.value} className="mt-4 md:mt-5">
              <AudiencePlans audience={a.value} plans={plans} />
            </TabsContent>
          ))}
        </Tabs>

        <section id="faqs" aria-labelledby="faqs-heading" className="mx-auto mt-10 max-w-2xl scroll-mt-24 md:mt-12">
          <h2 id="faqs-heading" className="text-center font-display text-2xl font-semibold tracking-tight">FAQs</h2>
          <FaqList className="mt-5" items={faqs} value={openFaq} onValueChange={setOpenFaq} />
        </section>

        <div className="mt-10 text-center">
          {plans[0]?.code === "free" && <PlanButton plan={plans[0]} filled />}
          <p className="mt-3 text-sm text-muted-foreground">
            Not sure which plan fits? <Link to="/organizer-demo" className="font-medium text-primary underline-offset-2 hover:underline">Talk to us</Link>
          </p>
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default Pricing;
