import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Loader2 } from "lucide-react";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import SeoHead from "@/components/SeoHead";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api, ApiError } from "@/lib/apiClient";

/** Opened from the link at the bottom of reminder emails. Needs one tap so mail scanners cannot unsubscribe people. */
const Unsubscribe = () => {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const [state, setState] = useState<"idle" | "working" | "done" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    setState("working");
    setError(null);
    try {
      await api.post("/api/public/email-unsubscribe", { token });
      setState("done");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "We couldn't update your choice. Please try again.");
      setState("error");
    }
  };

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <SeoHead title="Unsubscribe from emails | ExhibitTix" description="Stop receiving this kind of reminder email." robots="noindex, nofollow" />
      <Header />
      <main className="flex-1 flex items-center justify-center py-12 px-4">
        <Card className="w-full max-w-md">
          <CardHeader className="text-center">
            <CardTitle className="font-display text-2xl">
              {state === "done" ? "You're unsubscribed" : !token ? "Link not valid" : "Stop these emails?"}
            </CardTitle>
            <CardDescription>
              {state === "done"
                ? "We won't send you this kind of reminder email again. Ticket and payment emails are not affected. You can change this any time in your notification settings."
                : !token
                  ? "This link is missing its code. Use the link in the email, or open your notification settings."
                  : "You will no longer get this kind of reminder email. Ticket confirmations, refunds and account emails will still reach you."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            {token && state !== "done" && (
              <Button className="w-full" onClick={confirm} disabled={state === "working"}>
                {state === "working" && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}
                Unsubscribe
              </Button>
            )}
            <Button asChild variant="outline" className="w-full"><Link to="/">Go to ExhibitTix</Link></Button>
          </CardContent>
        </Card>
      </main>
      <Footer />
    </div>
  );
};

export default Unsubscribe;
