import { useState } from "react";
import { useLocation } from "react-router-dom";
import { MailCheck, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth, type AppUser } from "@/hooks/useAuth";
import { api, ApiError } from "@/lib/apiClient";

const DISMISS_KEY = "exhibittix-email-reminder-dismissed";

/**
 * Asks people who signed up with a password to confirm their email, so ticket, refund and event
 * notices reach a real inbox. It is only a reminder: nothing is blocked while it shows.
 *
 * It floats over the page instead of sitting in the page flow, so it never pushes the screen
 * taller than the window (that made a second scrollbar appear beside the dashboard's own), and it
 * can be dismissed for the rest of the visit.
 */
export function EmailVerificationBanner() {
  const { user, replaceUser } = useAuth();
  const { pathname } = useLocation();
  const [step, setStep] = useState<"idle" | "code">("idle");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(() => {
    try {
      return sessionStorage.getItem(DISMISS_KEY) === "1";
    } catch {
      return false;
    }
  });

  if (dismissed || !user || user.emailVerified !== false || pathname.startsWith("/auth")) return null;

  const dismiss = () => {
    try {
      sessionStorage.setItem(DISMISS_KEY, "1");
    } catch {
      /* private mode: dismissing still works for this page view */
    }
    setDismissed(true);
  };

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post("/api/auth/verify-email/send");
      setStep("code");
      toast.success("We sent a 6-digit code to your email.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "We couldn't send a code. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ user: AppUser }>("/api/auth/verify-email", { code: code.trim() });
      replaceUser(res.user);
      toast.success("Email confirmed. Thank you.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That didn't work. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="region"
      aria-label="Account reminder"
      className="fixed inset-x-3 bottom-24 z-40 rounded-2xl border bg-card p-4 text-sm shadow-lg sm:bottom-4 sm:left-auto sm:right-4 sm:w-96 md:bottom-4"
    >
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss email reminder"
        className="absolute right-2 top-2 rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
      <div className="flex items-start gap-3 pr-6">
        <MailCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <p>Confirm your email so we can reach you about tickets and bookings.</p>
      </div>
      <div className="mt-3">
        {step === "idle" ? (
          <Button size="sm" variant="outline" onClick={send} disabled={busy}>
            Send confirmation code
          </Button>
        ) : (
          <form onSubmit={confirm} className="flex flex-wrap items-center gap-2">
            <label htmlFor="email-verify-code" className="sr-only">6-digit code</label>
            <Input
              id="email-verify-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="6-digit code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              className="h-8 w-32"
            />
            <Button size="sm" type="submit" disabled={busy || code.length !== 6}>
              Confirm email
            </Button>
            <Button size="sm" type="button" variant="ghost" onClick={send} disabled={busy}>
              Send again
            </Button>
          </form>
        )}
        {error && <p role="alert" className="mt-2 text-destructive">{error}</p>}
      </div>
    </div>
  );
}
