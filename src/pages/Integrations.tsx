import { useState, type FormEvent } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { MarketingHero } from "@/components/layout/MarketingHero";
import SeoHead from "@/components/SeoHead";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError } from "@/lib/apiClient";

/**
 * Honest status: there is no public API or integration marketplace yet. The page says what exists
 * and collects what organizers want connected, so what gets built next follows real requests.
 */
const Integrations = () => {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [website, setWebsite] = useState(""); // honeypot
  const [state, setState] = useState<"idle" | "sending" | "done">("idle");
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (state === "sending") return;
    setError(null);
    if (name.trim().length < 2 || !email.includes("@") || message.trim().length < 10) {
      setError("Please add your name, your email and a sentence or two about what you want to connect.");
      return;
    }
    setState("sending");
    try {
      await api.post("/api/public/contact-requests", {
        userType: "organizer",
        source: "integrations_page",
        name: name.trim(),
        email: email.trim(),
        subject: "Integration request",
        message: message.trim(),
        website,
      });
      setState("done");
    } catch (err) {
      setState("idle");
      setError(err instanceof ApiError ? err.message : "We couldn't send your request. Please try again.");
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <SeoHead
        title="Integrations and API | ExhibitTix"
        description="What ExhibitTix connects to today, and a way to tell us which tools you need connected next."
        canonicalUrl="/integrations"
      />
      <Header />
      <main>
        <MarketingHero eyebrow="For organizers" title="Integrations and API" description="Tell us what you want ExhibitTix to connect to." />
        <section className="section-padding">
          <div className="container mx-auto max-w-2xl space-y-10">
            <div>
              <h2 className="font-display text-2xl font-semibold">Where we are today</h2>
              <ul className="mt-4 list-disc space-y-2 pl-6">
                <li>Payments are taken through Razorpay.</li>
                <li>ExhibitTix does not have a public API or ready-made connections to other tools yet.</li>
              </ul>
              <p className="mt-4 text-muted-foreground">
                We build integrations in the order organizers ask for them. If you need accounting, email, spreadsheets, a CRM or something else connected, tell us below.
              </p>
            </div>
            {state === "done" ? (
              <div role="status" className="rounded-xl border p-6">
                <p className="flex items-center gap-2 font-medium"><CheckCircle2 className="h-5 w-5 text-success-ink" aria-hidden="true" /> Thanks, we've got your request</p>
                <p className="mt-1 text-sm text-muted-foreground">We read every request and will reply by email if we have questions.</p>
              </div>
            ) : (
              <form onSubmit={submit} className="space-y-4" noValidate>
                <h2 className="font-display text-2xl font-semibold">Request an integration</h2>
                <div className="space-y-2">
                  <Label htmlFor="integration-name">Your name</Label>
                  <Input id="integration-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="integration-email">Email</Label>
                  <Input id="integration-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="integration-message">What do you want to connect, and why?</Label>
                  <Textarea id="integration-message" rows={5} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} />
                </div>
                <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
                  <label>Website<input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} /></label>
                </div>
                {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                <Button type="submit" disabled={state === "sending"}>
                  {state === "sending" && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                  Send request
                </Button>
              </form>
            )}
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
};

export default Integrations;
