import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { MarketingHero } from "@/components/layout/MarketingHero";
import SeoHead from "@/components/SeoHead";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { cleanReferralCode } from "@/lib/inviteLink";

/** Landing page for the link an organizer shares: explains the referral and shows the code to enter. */
const InviteOrganizers = () => {
  const [params] = useSearchParams();
  const code = cleanReferralCode(params.get("code"));
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      toast.success("Referral code copied");
    } catch {
      toast.error("Could not copy. Select the code and copy it instead.");
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <SeoHead
        title="You're invited to run your events on ExhibitTix"
        description="An organizer invited you to ExhibitTix. Create your organizer account and use their referral code on your first paid plan."
        canonicalUrl="/invite"
        robots="noindex,nofollow"
      />
      <Header />
      <main>
        <MarketingHero
          eyebrow="Organizer invite"
          title="You're invited to ExhibitTix"
          description="Another organizer thinks ExhibitTix will work for your events. Set up tickets, stalls and check-in in one place."
        />
        <section className="section-padding">
          <div className="container mx-auto max-w-2xl space-y-8">
            {code && (
              <Card>
                <CardContent className="flex flex-col items-start gap-3 p-6 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">Your referral code</p>
                    <p className="font-mono text-2xl font-semibold tracking-widest" data-testid="invite-code">{code}</p>
                  </div>
                  <Button type="button" variant="outline" onClick={copy}>
                    {copied ? <Check className="mr-2 h-4 w-4" aria-hidden="true" /> : <Copy className="mr-2 h-4 w-4" aria-hidden="true" />}
                    {copied ? "Copied" : "Copy code"}
                  </Button>
                </CardContent>
              </Card>
            )}
            <div>
              <h2 className="font-display text-2xl font-semibold">How it works</h2>
              <ol className="mt-4 list-decimal space-y-3 pl-6">
                <li>Create your free organizer account.</li>
                <li>Build your event and open the Plan page when you are ready to choose a paid plan.</li>
                <li>{code ? "Enter the referral code above before your first paid plan." : "Enter the referral code your friend gave you before your first paid plan."}</li>
              </ol>
              <p className="mt-4 text-sm text-muted-foreground">
                The organizer who invited you gets a credit toward their next plan once you pay for your first one. Credit is applied by ExhibitTix; see the referral terms on the Plan page.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Button asChild size="lg"><Link to="/auth?tab=signup">Create your organizer account</Link></Button>
              <Button asChild size="lg" variant="outline"><Link to="/organizers">See what organizers get</Link></Button>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
};

export default InviteOrganizers;
