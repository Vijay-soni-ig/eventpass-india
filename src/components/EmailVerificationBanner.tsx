import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation } from "react-router-dom";
import { MailCheck, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth, type AppUser } from "@/hooks/useAuth";
import { api, ApiError } from "@/lib/apiClient";
import { CONFIRM_EMAIL_EVENT } from "@/lib/emailConfirmation";

const DISMISS_KEY = "exhibittix-email-reminder-dismissed";

/**
 * Asks people who signed up with a password to confirm their email, so ticket, refund and event
 * notices reach a real inbox. It is only a reminder: nothing is blocked while it shows.
 *
 * It can be dismissed for the rest of the visit; My tickets brings it back when a ticket waits for it. It publishes its height as `--app-banner-h` so the
 * full-height dashboard can shrink by the same amount: without that the page was taller than the
 * window and a second scrollbar appeared beside the dashboard's own.
 */
export function EmailVerificationBanner() {
  const { user, replaceUser } = useAuth();
  const queryClient = useQueryClient();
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

  const ref = useRef<HTMLDivElement>(null);
  const visible = !dismissed && !!user && user.emailVerified === false && !pathname.startsWith("/auth");

  useEffect(() => {
    const root = document.documentElement;
    const el = ref.current;
    if (!visible || !el) {
      root.style.removeProperty("--app-banner-h");
      return;
    }
    const publish = () => root.style.setProperty("--app-banner-h", `${el.offsetHeight}px`);
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--app-banner-h");
    };
  }, [visible, step, error]);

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

  const asked = useRef(send);
  asked.current = send;
  useEffect(() => {
    const open = () => {
      setDismissed(false);
      window.scrollTo({ top: 0 });
      void asked.current();
    };
    window.addEventListener(CONFIRM_EMAIL_EVENT, open);
    return () => window.removeEventListener(CONFIRM_EMAIL_EVENT, open);
  }, []);

  if (!visible) return null;

  const confirm = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ user: AppUser }>("/api/auth/verify-email", { code: code.trim() });
      replaceUser(res.user);
      // Tickets that waited for this show now.
      void queryClient.invalidateQueries({ queryKey: ["event-tickets"] });
      void queryClient.invalidateQueries({ queryKey: ["event-ticket"] });
      toast.success("Email confirmed. Thank you.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That didn't work. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={ref} role="region" aria-label="Account reminder" className="relative border-b bg-muted/60 px-4 py-2 pr-10 text-sm">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2">
        <MailCheck className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <p className="min-w-0 flex-1 sm:min-w-[12rem]">
          <span className="sm:hidden">Confirm your email</span>
          <span className="hidden sm:inline">Confirm your email so we can reach you about tickets and bookings.</span>
        </p>
        {step === "idle" ? (
          <Button size="sm" variant="outline" onClick={send} disabled={busy}>
            <span className="sm:hidden">Send code</span><span className="hidden sm:inline">Send confirmation code</span>
          </Button>
        ) : (
          <form onSubmit={confirm} className="flex flex-wrap items-center gap-2">
            <label htmlFor="email-verify-code" className="sr-only">6-digit code</label>
            <Input
              id="email-verify-code"
              autoFocus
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
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss this reminder"
        className="absolute right-2 top-2 rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
