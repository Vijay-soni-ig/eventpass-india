import { useState } from "react";
import { useLocation } from "react-router-dom";
import { MailCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth, type AppUser } from "@/hooks/useAuth";
import { api, ApiError } from "@/lib/apiClient";

/**
 * Asks people who signed up with a password to confirm their email, so ticket, refund and event
 * notices reach a real inbox. It is only a reminder: nothing is blocked while it shows.
 */
export function EmailVerificationBanner() {
  const { user, replaceUser } = useAuth();
  const { pathname } = useLocation();
  const [step, setStep] = useState<"idle" | "code">("idle");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!user || user.emailVerified !== false || pathname.startsWith("/auth")) return null;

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
    <div role="region" aria-label="Email confirmation" className="border-b bg-muted/60 px-4 py-2 text-sm">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2">
        <MailCheck className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <p className="flex-1 min-w-[12rem]">
          Confirm your email so we can reach you about tickets and bookings.
        </p>
        {step === "idle" ? (
          <Button size="sm" variant="outline" onClick={send} disabled={busy}>
            Send confirmation code
          </Button>
        ) : (
          <form onSubmit={confirm} className="flex items-center gap-2">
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
        {error && <p role="alert" className="w-full text-destructive">{error}</p>}
      </div>
    </div>
  );
}
