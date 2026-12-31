import { useState } from "react";
import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";
import { Loader2 } from "lucide-react";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import SeoHead from "@/components/SeoHead";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { api, ApiError } from "@/lib/apiClient";

const COPY = {
  confirm: {
    seo: "Start your weekend plan", ask: "Start your weekend plan?", button: "Yes, send me the plan", done: "You're in",
    askText: "One email every Thursday with what's on at the weekend. You can stop any time.",
    doneText: "Your first plan comes on Thursday, if there is something on in your city that weekend.",
  },
  stop: {
    seo: "Stop the weekend plan", ask: "Stop the weekend plan?", button: "Stop these emails", done: "You won't get it any more",
    askText: "You will no longer get the Thursday email. Emails about tickets, payments and your account will still reach you.",
    doneText: "We won't send you the weekend plan again. Emails about tickets, payments and your account are not affected.",
  },
} as const;

/** Opened from the weekend plan emails. One tap to confirm or stop, so mail scanners that open links change nothing. */
const WeekendPlan = () => {
  const { action } = useParams();
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const [state, setState] = useState<"idle" | "working" | "done" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  if (action !== "confirm" && action !== "stop") return <Navigate to="/" replace />;
  const copy = COPY[action];

  const confirm = async () => {
    setState("working");
    setError(null);
    try {
      await api.post(`/api/public/weekend-plan/${action}`, { token });
      setState("done");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "We couldn't update your choice. Please try again.");
      setState("error");
    }
  };

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <SeoHead title={`${copy.seo} | ExhibitTix`} description="The Thursday email with events for your weekend." robots="noindex, nofollow" />
      <Header />
      <main className="flex-1 flex items-center justify-center py-12 px-4">
        <Card className="w-full max-w-md">
          <CardHeader className="text-center">
            <h1 className="font-display text-2xl font-semibold">
              {state === "done" ? copy.done : !token ? "Link not valid" : copy.ask}
            </h1>
            <CardDescription>
              {state === "done"
                ? copy.doneText
                : !token
                  ? "This link is missing its code. Use the button in the email."
                  : copy.askText}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            {token && state !== "done" && (
              <Button className="w-full" onClick={confirm} disabled={state === "working"}>
                {state === "working" && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}
                {copy.button}
              </Button>
            )}
            <Button asChild variant="outline" className="w-full"><Link to="/">See what's on</Link></Button>
          </CardContent>
        </Card>
      </main>
      <Footer />
    </div>
  );
};

export default WeekendPlan;
