import { Link } from "react-router-dom";
import { ArrowRight, BarChart3, Building2, CalendarDays, LayoutDashboard, LineChart, Map, Ticket, Users } from "lucide-react";
import { NewsletterSignup } from "@/components/content/NewsletterSignup";
import { Button } from "@/components/ui/button";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import SeoHead from "@/components/SeoHead";
import StructuredData from "@/components/StructuredData";
import { FaqList } from "@/components/ui/faq-list";
import { useAuth } from "@/hooks/useAuth";
import { usePublicPlans } from "@/hooks/usePublicPlans";
import { getListExhibitionHref } from "@/components/layout/profileMenuItems";
import { commissionShort, hasCommission } from "@/lib/commission";
import { buildFaqJsonLd } from "@/lib/faqSchema";
import { planCadence, planPrice, plansOnSale } from "@/lib/planCatalogue";

/** What an organizer gets, told once. */
const FEATURES = [
  { icon: CalendarDays, title: "Your event page", description: "Create and publish an event with pictures, dates, schedule and speakers. Your team works on it with you." },
  { icon: Map, title: "Hall map and stalls", description: "Draw the hall or upload your plan, set stall prices, and see what is booked and what is free." },
  { icon: Building2, title: "Exhibitors", description: "They apply, pick a stall and pay online. You approve and follow every booking." },
  { icon: Ticket, title: "Tickets and check-in", description: "Free or paid tickets with a QR code. Scan them at the door with a phone." },
  { icon: Users, title: "Leads for your exhibitors", description: "Exhibitors save the visitors they meet and follow up after the event." },
  { icon: BarChart3, title: "Reports", description: "Sales, refunds, stalls, attendance and leads, during the event and after it." },
];

const STEPS = [
  { title: "Create the event", description: "Add the details, the hall and the prices." },
  { title: "Publish and sell", description: "Visitors buy tickets, exhibitors book stalls." },
  { title: "Run the day", description: "Scan tickets and watch who has arrived." },
  { title: "See the results", description: "Money, attendance and leads in one report." },
];

const faqs = [
  {
    question: "Who is ExhibitTix for?",
    answer: "Anyone who runs exhibitions, trade shows, conferences, workshops or other events in India, from one small event to many large ones.",
  },
  {
    question: "Can I sell stalls from a hall map?",
    answer: "Yes. Draw the hall in ExhibitTix or upload your plan, set a price for each stall, and exhibitors pick a free stall on the map. Two people can never book the same stall.",
  },
  {
    question: "What can exhibitors do themselves?",
    answer: "They have their own dashboard for applications, stall bookings, payments, team members and the leads they collect.",
  },
  {
    question: "How does check-in work?",
    answer: "Every ticket has a QR code. Your team scans it with a phone, and a ticket that was already used is refused.",
  },
  {
    question: "What will I see after the event?",
    answer: "Registrations, ticket and stall sales, refunds, attendance and leads, for each event. You can download the lists.",
  },
];

const faqJsonLd = buildFaqJsonLd(faqs);

function OrganizerDashboardPreview() {
  return (
    <div
      className="relative rounded-2xl border border-white/15 bg-brand-navy-deep p-3 shadow-2xl md:p-4"
      aria-label="Illustration of the ExhibitTix organizer dashboard"
    >
      <div className="rounded-xl border border-white/10 bg-brand-navy overflow-hidden">
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <div className="flex items-center gap-2">
            <div className="h-7 w-7 rounded-lg bg-primary flex items-center justify-center">
              <LayoutDashboard className="h-3.5 w-3.5 text-primary-foreground" aria-hidden="true" />
            </div>
            <div>
              <div className="text-xs font-medium text-white/70">ORGANIZER WORKSPACE</div>
              <div className="text-xs font-semibold text-white">Organizer event dashboard</div>
            </div>
          </div>
          <span className="rounded-full bg-success/25 px-2 py-1 text-xs font-medium text-white">
            Published
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-4">
          {[
            ["Registrations", "Live"],
            ["Ticket sales", "Live"],
            ["Occupancy", "Live"],
            ["Leads", "Live"],
          ].map(([label, value]) => (
            <div key={label} className="rounded-lg border border-white/10 bg-white/[0.03] p-3">
              <div className="text-xs text-white/70">{label}</div>
              <div className="mt-1 text-sm font-semibold text-white">{value}</div>
            </div>
          ))}
        </div>

        <div className="grid gap-3 p-3 pt-0 md:grid-cols-[1.15fr_.85fr]">
          <div className="rounded-lg border border-white/10 bg-white/[0.03] p-3">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-medium text-white/70">Ticket sales</span>
              <LineChart className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            </div>
            <div className="flex h-44 items-end gap-1.5">
              {[35, 44, 38, 58, 52, 72, 68, 84, 77, 94, 88, 100].map((height, index) => (
                <div
                  key={index}
                  className="flex-1 rounded-t-sm bg-primary/80"
                  style={{ height: `${height}%` }}
                />
              ))}
            </div>
          </div>

          <div className="rounded-lg border border-white/10 bg-white/[0.03] p-3">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-medium text-white/70">Floor plan</span>
              <Map className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {Array.from({ length: 16 }).map((_, index) => (
                <div
                  key={index}
                  aria-hidden="true"
                  className={`aspect-square rounded-sm border ${
                    [1, 2, 5, 6, 9, 10, 14].includes(index)
                      ? "border-primary/40 bg-primary/20 text-primary"
                      : "border-white/10 bg-white/[0.03] text-white/70"
                  }`}
                />
              ))}
            </div>
            <div className="mt-3 flex items-center gap-3 text-xs text-white/70">
              <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-primary/70" />Booked</span>
              <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-white/10" />Available</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function Organizers() {
  const { user } = useAuth();
  // The price line follows the plans a platform admin edits.
  const { data: live } = usePublicPlans();
  const plans = plansOnSale(live);
  const free = plans.find((p) => p.code === "free");
  const forEvents = plans.find((p) => !p.exhibitions && p.price > 0);
  const forExhibitions = plans.find((p) => p.exhibitions && p.price > 0);
  const commission = live?.commission ?? null;
  const from = [forEvents && `events without stalls from ${planPrice(forEvents)} ${planCadence(forEvents)}`, forExhibitions && `exhibitions from ${planPrice(forExhibitions)} ${planCadence(forExhibitions)}`].filter(Boolean).join(", ");

  return (
    <div className="min-h-screen bg-background">
      {faqJsonLd && <StructuredData id="faq-page" data={faqJsonLd} />}
      <SeoHead title="Exhibition Management Software for Organizers | ExhibitTix" description="Manage exhibitions, venues, stalls, exhibitors, visitors, ticketing, check-in, leads and analytics from one platform with ExhibitTix." canonicalUrl="/organizers" ogTitle="Exhibition Management Software for Organizers | ExhibitTix" ogDescription="Everything you need to plan, operate and measure your next exhibition." />
      <Header />

      <main>
        <section className="bg-brand-navy-deep text-white">
          <div className="container mx-auto grid items-center gap-10 px-4 py-12 md:py-16 lg:grid-cols-[.9fr_1.1fr]">
            <div>
              <p className="text-sm font-medium text-accent">For organizers</p>
              <h1 className="mt-3 max-w-2xl font-display text-4xl font-semibold leading-tight tracking-tight md:text-5xl">Run your whole exhibition from one place.</h1>
              <p className="mt-4 max-w-xl text-base leading-7 text-white/75 md:text-lg">Sell tickets and stalls, check visitors in at the door, and see how it went.</p>
              <div className="mt-7 flex flex-col gap-3 sm:flex-row">
                <Button asChild size="lg"><Link to={getListExhibitionHref(user)}>Create your event</Link></Button>
                <Button asChild size="lg" variant="outline" className="border-white/20 bg-white/5 text-white hover:bg-white/10 hover:text-white"><Link to="/organizer-demo">Book a demo</Link></Button>
              </div>
            </div>
            <div className="hidden lg:block"><OrganizerDashboardPreview /></div>
          </div>
        </section>

        <section aria-labelledby="features-heading" className="container mx-auto px-4 py-10 md:py-14">
          <h2 id="features-heading" className="font-display text-2xl font-semibold tracking-tight md:text-3xl">What you get</h2>
          <ul className="mt-5 grid gap-x-8 gap-y-5 md:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map(({ icon: Icon, title, description }) => (
              <li key={title} className="flex gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10"><Icon className="h-5 w-5 text-primary" aria-hidden="true" /></span>
                <div>
                  <h3 className="font-semibold">{title}</h3>
                  <p className="mt-1 text-sm leading-6 text-muted-foreground">{description}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="steps-heading" className="bg-muted/35">
          <div className="container mx-auto px-4 py-10 md:py-14">
            <h2 id="steps-heading" className="font-display text-2xl font-semibold tracking-tight md:text-3xl">How it works</h2>
            <ol className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {STEPS.map((step, index) => (
                <li key={step.title} className="rounded-xl border border-border bg-card p-4">
                  <h3 className="font-semibold">{index + 1}. {step.title}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{step.description}</p>
                </li>
              ))}
            </ol>
            <p className="mt-4 text-sm">
              <Link to="/how-exhibitions-work" className="inline-flex min-h-11 items-center gap-1 font-medium text-primary underline-offset-2 hover:underline">See each step<ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
            </p>
          </div>
        </section>

        <section aria-labelledby="price-heading" className="container mx-auto px-4 py-10 text-center md:py-14">
          <h2 id="price-heading" className="font-display text-2xl font-semibold tracking-tight md:text-3xl">{hasCommission(commission) ? "Simple prices" : "0% commission"}</h2>
          <p className="mx-auto mt-3 max-w-xl text-muted-foreground">
            {hasCommission(commission) ? `A ${commissionShort(commission)} platform fee applies to paid orders.` : "You keep all of your ticket and stall sales."}{" "}
            {free && "Start free with one small event."}{from && ` Then ${from}.`}
          </p>
          <Button asChild variant="outline" className="mt-5"><Link to="/pricing">See the plans</Link></Button>
        </section>

        <section aria-labelledby="faqs-heading" className="mx-auto max-w-2xl px-4 pb-10 md:pb-14">
          <h2 id="faqs-heading" className="text-center font-display text-2xl font-semibold tracking-tight">FAQs</h2>
          <FaqList className="mt-5" items={faqs} />
        </section>

        <section aria-label="Email sign-up" className="container mx-auto px-4 pb-12">
          <NewsletterSignup source="organizers_page" className="relative mx-auto max-w-2xl rounded-xl border bg-muted/30 p-6" />
        </section>
      </main>

      <Footer />
    </div>
  );
}
