import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { Clock, Info, Stamp } from "lucide-react";
import Footer from "@/components/layout/Footer";
import Header from "@/components/layout/Header";
import SeoHead from "@/components/SeoHead";
import { StampRow } from "@/components/tickets/StampRow";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/loading-state";
import { useMyExpoPass } from "@/hooks/useExpoPass";
import { api, ApiError } from "@/lib/apiClient";

type Outcome =
  | { kind: "stamped"; first: boolean; eventId: string; companyName: string }
  | { kind: "wait"; until: number }
  | { kind: "refused"; code: string; message: string; eventId?: string }
  | { kind: "failed" };

/** Where the QR sign at a stall leads: it puts the stamp on the pass at once and shows how many are left. */
export default function StampPage() {
  const { token } = useParams();
  const queryClient = useQueryClient();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [left, setLeft] = useState(0);
  const asked = useRef<string | null>(null);

  const stamp = useCallback(async () => {
    setOutcome(null);
    try {
      const res = await api.post<{ stamped: boolean; eventId: string; companyName: string }>("/api/expo-pass/stamp", { token });
      void queryClient.invalidateQueries({ queryKey: ["expo-pass", res.eventId] });
      setOutcome({ kind: "stamped", first: res.stamped, eventId: res.eventId, companyName: res.companyName });
    } catch (error) {
      const body = error instanceof ApiError ? (error.body as { code?: string; seconds?: number; eventId?: string } | undefined) : undefined;
      if (body?.code === "WAIT" && body.seconds) {
        setLeft(body.seconds);
        setOutcome({ kind: "wait", until: Date.now() + body.seconds * 1000 });
      } else if (error instanceof ApiError && body?.code) setOutcome({ kind: "refused", code: body.code, message: error.message, eventId: body.eventId });
      else setOutcome({ kind: "failed" });
    }
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!token || asked.current === token) return;
    asked.current = token;
    void stamp();
  }, [stamp, token]);

  // Two stalls within a minute: count down, then try again by itself.
  const until = outcome?.kind === "wait" ? outcome.until : null;
  useEffect(() => {
    if (until === null) return;
    const timer = window.setInterval(() => {
      const seconds = Math.ceil((until - Date.now()) / 1000);
      setLeft(Math.max(0, seconds));
      if (seconds <= 0) { window.clearInterval(timer); void stamp(); }
    }, 500);
    return () => window.clearInterval(timer);
  }, [stamp, until]);

  const { data: pass } = useMyExpoPass(outcome?.kind === "stamped" ? outcome.eventId : undefined);

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SeoHead title="Expo Pass stamp | ExhibitTix" robots="noindex, nofollow" />
      <Header />
      <main className="container mx-auto w-full max-w-md flex-1 px-4 py-10 text-center" aria-live="polite">
        {!outcome && <LoadingState label="Getting your stamp..." />}

        {outcome?.kind === "stamped" && (
          <div className="space-y-6">
            <span className="mx-auto flex h-24 w-24 items-center justify-center rounded-full bg-primary text-primary-foreground motion-safe:animate-in motion-safe:zoom-in-50"><Stamp className="h-12 w-12" aria-hidden="true" /></span>
            <div className="space-y-1">
              <h1 className="break-words font-display text-2xl font-semibold">{outcome.first ? "You got a stamp!" : "You already have this stamp"}</h1>
              <p className="break-words text-muted-foreground">{outcome.companyName}</p>
            </div>
            {pass && (
              <div className="space-y-3">
                <StampRow stalls={pass.progress.stalls} invites={pass.progress.invites} needed={pass.progress.needed} className="justify-center" />
                <p className="font-medium">{pass.progress.unlocked ? "Offers unlocked!" : `${pass.progress.needed - pass.progress.total} more to unlock the offers`}</p>
              </div>
            )}
            <Button asChild className="w-full"><Link to={`/expo-pass/${outcome.eventId}`}>{pass?.progress.unlocked ? "See my offers" : "Open my Expo Pass"}</Link></Button>
            <Link to={`/my-expo/${outcome.eventId}`} className="inline-flex min-h-11 items-center text-sm text-primary hover:underline">Keep a note or photo of this stall</Link>
          </div>
        )}

        {outcome?.kind === "wait" && (
          <div className="space-y-4">
            <Clock className="mx-auto h-16 w-16 text-primary" aria-hidden="true" />
            <h1 className="font-display text-2xl font-semibold">Your stamp comes in <span className="tabular-nums" aria-live="off">{left}</span> seconds</h1>
            <p className="text-muted-foreground">Stamps are a minute apart, so take a look around the stall. Keep this page open.</p>
          </div>
        )}

        {outcome?.kind === "refused" && (
          <div className="space-y-4">
            <Info className="mx-auto h-16 w-16 text-muted-foreground" aria-hidden="true" />
            <h1 className="font-display text-2xl font-semibold">No stamp this time</h1>
            <p className="text-muted-foreground">{outcome.message}</p>
            {outcome.code === "NOT_ENTERED" && <Button asChild className="w-full"><Link to="/my-tickets">Show my ticket</Link></Button>}
            {outcome.code === "NOT_ENTERED" && outcome.eventId && <Link to={`/event/${outcome.eventId}`} className="inline-flex min-h-11 items-center text-sm text-primary hover:underline">No ticket yet? See the event</Link>}
          </div>
        )}

        {outcome?.kind === "failed" && (
          <div className="space-y-4">
            <Info className="mx-auto h-16 w-16 text-muted-foreground" aria-hidden="true" />
            <h1 className="font-display text-2xl font-semibold">We couldn't reach the server</h1>
            <p className="text-muted-foreground">Halls often have a weak signal. Your stamp isn't lost, try again.</p>
            <Button className="w-full" onClick={() => void stamp()}>Try again</Button>
          </div>
        )}
      </main>
      <Footer />
    </div>
  );
}
