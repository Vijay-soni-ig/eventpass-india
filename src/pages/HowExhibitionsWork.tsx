import { Link } from "react-router-dom";
import { BarChart3, FileText, Megaphone, Ticket } from "lucide-react";
import { MarketingHero } from "@/components/layout/MarketingHero";
import { Button } from "@/components/ui/button";
import SeoHead from "@/components/SeoHead";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { useAuth } from "@/hooks/useAuth";
import { usePublicPlans } from "@/hooks/usePublicPlans";
import { commissionShort, hasCommission } from "@/lib/commission";
import { planCadence, planPrice, plansOnSale } from "@/lib/planCatalogue";
import { getListExhibitionHref } from "@/components/layout/profileMenuItems";

const STEPS = [
  {
    icon: FileText,
    title: "Create your listing",
    description: "Sign up as an organizer, then add the name, pictures, venue and dates.",
    details: ["Save a draft and come back any time", "See the page before anyone else does"],
  },
  {
    icon: Ticket,
    title: "Set up tickets and stalls",
    description: "Add ticket types with a price and a limit. For an exhibition, draw the hall and price the stalls.",
    details: ["Free or paid tickets, early prices", "Exhibitors pick their stall on the hall map"],
  },
  {
    icon: Megaphone,
    title: "Publish and sell",
    description: "Your event shows up in search on ExhibitTix, and you get a link to share.",
    details: ["Tickets with a QR code go out by email", "Each booking shows in your dashboard"],
  },
  {
    icon: BarChart3,
    title: "Run the day",
    description: "Scan tickets at the door and follow sales, stalls and visitors in one place.",
    details: ["Check in with a phone", "Reports after the event"],
  },
];

/** Four steps and the price. What the product does is told once, on /organizers. */
const HowExhibitionsWork = () => {
  const { user } = useAuth();
  // Prices and the commission line follow what a platform admin has set.
  const { data: live } = usePublicPlans();
  const plans = plansOnSale(live);
  const free = plans.find((p) => p.code === "free");
  const firstPaid = plans.find((p) => p.exhibitions && p.price > 0);
  const charging = hasCommission(live?.commission ?? null);

  return (
    <div className="min-h-screen bg-background">
      <SeoHead title="How to List Your Exhibition | ExhibitTix" description="A step-by-step guide to listing an exhibition on ExhibitTix, from creating the event to opening stall bookings and ticket sales." canonicalUrl="/how-exhibitions-work" />
      <Header />
      <main>
        <MarketingHero photo="exhibition" eyebrow="For organizers" title="How to list your exhibition" description="Four steps from an idea to visitors at your door." />

        <section aria-label="Steps" className="container mx-auto px-4 py-10 md:py-14">
          <ol className="grid gap-3 md:grid-cols-2 md:gap-4 xl:grid-cols-4">
            {STEPS.map((step, index) => (
              <li key={step.title} className="rounded-xl border border-border bg-card p-5">
                <div className="flex items-center gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                    <step.icon className="h-5 w-5 text-primary" aria-hidden="true" />
                  </span>
                  <h2 className="text-lg font-semibold">{index + 1}. {step.title}</h2>
                </div>
                <p className="mt-3 text-muted-foreground">{step.description}</p>
                <ul className="mt-3 list-disc space-y-1 pl-5 text-sm">
                  {step.details.map((detail) => <li key={detail}>{detail}</li>)}
                </ul>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="price-heading" className="container mx-auto px-4 pb-12 text-center md:pb-16">
          <h2 id="price-heading" className="font-display text-2xl font-semibold tracking-tight md:text-3xl">What it costs</h2>
          <p className="mx-auto mt-3 max-w-xl text-muted-foreground">
            {free ? "Your first small event is free." : "You pay for the event, not for each ticket."}
            {firstPaid && ` Bigger exhibitions start at ${planPrice(firstPaid)} ${planCadence(firstPaid)}.`}{" "}
            {charging ? `A ${commissionShort(live?.commission ?? null)} platform fee applies to paid orders.` : "We take no commission on tickets or stalls."}{" "}
            <Link to="/pricing" className="font-medium text-primary underline-offset-2 hover:underline">See all plans</Link>
          </p>
          <Button asChild size="lg" className="mt-6">
            <Link to={getListExhibitionHref(user)}>Create your event</Link>
          </Button>
          <p className="mt-3 text-sm text-muted-foreground">
            Want someone to show you first? <Link to="/organizer-demo" className="font-medium text-primary underline-offset-2 hover:underline">Book a demo</Link>
          </p>
        </section>
      </main>
      <Footer />
    </div>
  );
};

export default HowExhibitionsWork;
