import { useId, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { api, ApiError } from "@/lib/apiClient";
import { NEWSLETTER_CONSENT_TEXT } from "@/lib/newsletterConsent";

export type NewsletterSource = "guides" | "guide_article" | "organizers_page" | "website";

/** Email sign-up for organizer guides and updates. The consent box starts unticked and is required. */
export function NewsletterSignup({ source, className }: { source: NewsletterSource; className?: string }) {
  const id = useId();
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [website, setWebsite] = useState(""); // honeypot, hidden from people
  const [state, setState] = useState<"idle" | "sending" | "done">("idle");
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (state === "sending") return;
    setError(null);
    if (!consent) {
      setError("Please tick the box so we know you want these emails.");
      return;
    }
    setState("sending");
    try {
      await api.post("/api/public/newsletter", { email, source, consent: true, website });
      setState("done");
    } catch (err) {
      setState("idle");
      setError(err instanceof ApiError ? err.message : "We couldn't save your email. Please try again.");
    }
  };

  if (state === "done") {
    return (
      <div className={className} role="status">
        <p className="flex items-center gap-2 font-medium"><CheckCircle2 className="h-5 w-5 text-success-ink" aria-hidden="true" /> You're on the list</p>
        <p className="mt-1 text-sm text-muted-foreground">We'll email you when we publish new guides and product updates.</p>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className={className} noValidate aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="font-display text-lg font-semibold">Get new guides by email</h2>
      <p className="mt-1 text-sm text-muted-foreground">Practical tips for running events, plus product updates for organizers.</p>
      <div className="mt-4 flex flex-col gap-3 sm:flex-row">
        <div className="flex-1">
          <Label htmlFor={`${id}-email`} className="sr-only">Email address</Label>
          <Input id={`${id}-email`} type="email" inputMode="email" autoComplete="email" required placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <Button type="submit" disabled={state === "sending"}>
          {state === "sending" && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
          Subscribe
        </Button>
      </div>
      <div className="mt-3 flex items-start gap-2">
        <Checkbox id={`${id}-consent`} aria-label={NEWSLETTER_CONSENT_TEXT} checked={consent} onCheckedChange={(v) => setConsent(v === true)} className="mt-0.5" />
        <Label htmlFor={`${id}-consent`} className="text-sm font-normal leading-snug text-muted-foreground">
          {NEWSLETTER_CONSENT_TEXT} <Link to="/privacy" className="underline underline-offset-2">Privacy policy</Link>
        </Label>
      </div>
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>Website<input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} /></label>
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
    </form>
  );
}
