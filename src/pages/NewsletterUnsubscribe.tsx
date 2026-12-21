import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Loader2 } from "lucide-react";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import SeoHead from "@/components/SeoHead";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api, ApiError } from "@/lib/apiClient";

/** Opened from the link in a newsletter email. One tap to confirm, so mail scanners cannot unsubscribe people. */
const NewsletterUnsubscribe = () => {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const [state, setState] = useState<"idle" | "working" | "done" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    setState("working");
    setError(null);
    try {
      await api.post("/api/public/newsletter/unsubscribe", { token });
      setState("done");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "We couldn't update your choice. Please try again.");
      setState("error");
    }
  };

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <SeoHead title="Unsubscribe from guides and updates | ExhibitTix" description="Stop receiving ExhibitTix guides and product updates." robots="noindex, nofollow" />
      <Header />
      <main className="flex-1 flex items-center justify-center py-12 px-4">
        <Card className="w-full max-w-md">
          <CardHeader className="text-center">
            <CardTitle className="font-display text-2xl">
              {state === "done" ? "You're unsubscribed" : !token ? "Link not valid" : "Stop these emails?"}
            </CardTitle>
            <CardDescription>
              {state === "done"
                ? "We won't send you guides or product updates again. Emails about tickets, payments and your account are not affected."
                : !token
                  ? "This link is missing its code. Use the link at the bottom of the email."
                  : "You will no longer get ExhibitTix guides and product updates. Emails about tickets, payments and your account will still reach you."}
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

export default NewsletterUnsubscribe;
