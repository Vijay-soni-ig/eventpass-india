import { useId, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Loader2, MailCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, ApiError } from "@/lib/apiClient";
import { WEEKEND_PLAN_CONSENT_TEXT } from "@/lib/weekendPlan";

/** Sign-up for the Thursday email. The form is for nothing else, so sending it is the yes; the address is confirmed by email. */
export function WeekendPlanSignup({ city }: { city: string | null }) {
  const id = useId();
  const [email, setEmail] = useState("");
  const [website, setWebsite] = useState(""); // honeypot, hidden from people
  const [state, setState] = useState<"idle" | "sending" | "done">("idle");
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (state === "sending") return;
    setError(null);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError("Enter your email address, like name@example.com.");
    setState("sending");
    try {
      await api.post("/api/public/weekend-plan", { email: email.trim(), city, website });
      setState("done");
    } catch (err) {
      setState("idle");
      setError(err instanceof ApiError ? err.message : "We couldn't save your email. Please try again.");
    }
  };

  return (
    <section className="container mx-auto px-4 pb-14 pt-9 sm:pt-12" aria-labelledby={`${id}-title`}>
      <div className="relative grid items-center gap-5 rounded-3xl bg-sun p-5 text-sun-foreground sm:p-8 md:grid-cols-2">
        <div>
          <h2 id={`${id}-title`} className="font-display text-xl font-semibold leading-tight sm:text-2xl">Your weekend plan, every Thursday</h2>
          <p className="mt-1.5 text-sm">{WEEKEND_PLAN_CONSENT_TEXT}</p>
        </div>
        {state === "done" ? (
          <p role="status" className="flex items-start gap-3 font-medium"><MailCheck className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />Check your inbox and tap the button in our email to start.</p>
        ) : (
          <form onSubmit={submit} noValidate>
            <div className="flex flex-col gap-2 sm:flex-row">
              <label htmlFor={`${id}-email`} className="sr-only">Your email</label>
              <Input
                id={`${id}-email`} type="email" inputMode="email" autoComplete="email" placeholder="Your email" value={email}
                onChange={(e) => setEmail(e.target.value)} aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined}
                className="h-12 border-transparent sm:flex-1 bg-card text-foreground"
              />
              <Button type="submit" disabled={state === "sending"} className="h-12 md:h-12 bg-brand-navy text-on-brand hover:bg-brand-navy-deep">
                {state === "sending" && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                Send me ideas
              </Button>
            </div>
            <p className="mt-2 text-xs">For events {city ? `in ${city}` : "across India"}. <Link to="/privacy" className="underline underline-offset-2">Privacy policy</Link></p>
            {error && <p id={`${id}-error`} role="alert" className="mt-2 text-sm font-semibold">{error}</p>}
            <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
              <label>Website<input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} /></label>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
