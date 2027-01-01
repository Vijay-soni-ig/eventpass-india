import { Link } from "react-router-dom";
import { MarketingHero } from "@/components/layout/MarketingHero";
import { 
  Building2, CheckCircle2, ArrowRight, TrendingUp, Users, 
  BarChart3, Globe, Shield, Zap, Headphones
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import SeoHead from "@/components/SeoHead";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { useAuth } from "@/hooks/useAuth";
import { getListExhibitionHref } from "@/components/layout/profileMenuItems";

const ForExhibitors = () => {
  const { user } = useAuth();
  const listExhibitionHref = getListExhibitionHref(user);
  const benefits = [
    { icon: Globe, title: "Reach more visitors", description: "Get discovered by visitors searching for exhibitions and events across India" },
    { icon: TrendingUp, title: "Boost sales", description: "Sell tickets and stall spaces online with secure payments" },
    { icon: BarChart3, title: "See how you are doing", description: "Tickets, stalls and money in one dashboard" },
    { icon: Shield, title: "Safe payments", description: "Every payment is checked before a ticket or stall is confirmed" },
    { icon: Zap, title: "Easy setup", description: "List your exhibition in minutes with our simple form" },
    { icon: Headphones, title: "Help when you need it", description: "Guides in the help center, and a support team you can write to" },
  ];

  return (
    <div className="min-h-screen bg-background">
      <SeoHead title="List Your Exhibition on ExhibitTix | For Organizers" description="List your exhibition on ExhibitTix: publish the event, open stall bookings and sell tickets to visitors across India." canonicalUrl="/exhibitors" />
      <Header />
      <main>

      {/* Hero */}
      <MarketingHero photo="exhibition" size="large" eyebrow="For exhibitors and organizers" title="List your exhibition and reach more visitors" description={"Join our first founding organizers and exhibitors: sell tickets, manage bookings, and grow your audience with ExhibitTix."}>
          <div className="flex flex-wrap gap-4">
            <Button asChild variant="hero" size="xl" className="gap-2">
              <Link to={listExhibitionHref}>
                <Building2 className="w-5 h-5" />
                Create exhibition
              </Link>
            </Button>
            <Button asChild variant="ghost" size="xl" className="text-on-brand hover:bg-primary-foreground/10 hover:text-on-brand">
              <Link to="/exhibitor-dashboard">
                Exhibitor dashboard
              </Link>
            </Button>
          </div>
      </MarketingHero>

      {/* Benefits */}
      <section className="section-padding">
        <div className="container mx-auto">
          <div className="section-header">
            <h2 className="section-title">Why list with us?</h2>
            <p className="section-subtitle">Everything you need to make your exhibition a success</p>
          </div>
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            {benefits.map((benefit, index) => (
              <Card key={index} className="card-premium p-6">
                <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center mb-4">
                  <benefit.icon className="w-6 h-6 text-primary" />
                </div>
                <h3 className="font-display text-lg font-semibold mb-2">{benefit.title}</h3>
                <p className="text-muted-foreground text-sm">{benefit.description}</p>
              </Card>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="section-padding bg-muted/30">
        <div className="container mx-auto text-center">
          <h2 className="section-title mb-4">Ready to get started?</h2>
          <p className="text-muted-foreground mb-8 max-w-xl mx-auto">
            Create your first exhibition listing in minutes. It's free to get started!
          </p>
          <Button asChild variant="default" size="xl" className="gap-2">
            <Link to={listExhibitionHref}>
              Create exhibition
              <ArrowRight className="w-5 h-5" />
            </Link>
          </Button>
        </div>
      </section>

      </main>
      <Footer />
    </div>
  );
};

export default ForExhibitors;
