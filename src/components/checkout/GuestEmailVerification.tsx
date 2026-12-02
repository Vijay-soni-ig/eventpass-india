import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { MailCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { useAuth } from "@/hooks/useAuth";
import { api, ApiError } from "@/lib/apiClient";

/**
 * Guest ticket checkout (UX review P1 #2). The visitor confirms their email with a 6-digit code
 * instead of creating a password. Verifying signs them in (a visitor account is created on first
 * use); the reservation, order and payment calls that follow are the normal authenticated ones.
 */
export function GuestEmailVerification({
  email,
  fullName,
  signInPath,
  onVerified,
}: {
  email: string;
  fullName: string;
  /** Where "Sign in with a password" goes, including the redirect back to checkout. */
  signInPath: string;
  onVerified: () => void;
}) {
  const { signInWithEmailCode } = useAuth();
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState("");
  const [needsPassword, setNeedsPassword] = useState(false);
  const [resendIn, setResendIn] = useState(0);

  const normalizedEmail = email.trim().toLowerCase();
  const detailsReady = fullName.trim().length > 0 && /^\S+@\S+\.\S+$/.test(normalizedEmail);

  // If the visitor edits the email after a code was sent, the old code no longer applies.
  useEffect(() => {
    if (sentTo && sentTo !== normalizedEmail) {
      setSentTo(null);
      setCode("");
      setError("");
    }
  }, [normalizedEmail, sentTo]);

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = window.setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [resendIn]);

  const sendCode = async () => {
    if (!detailsReady || !acceptedTerms || sending) return;
    setSending(true);
    setError("");
    setNeedsPassword(false);
    try {
      await api.post("/api/auth/email-code", { email: normalizedEmail });
      setSentTo(normalizedEmail);
      setCode("");
      setResendIn(60);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "We couldn't send a code. Please try again.");
      if (err instanceof ApiError && err.details?.code === "EMAIL_CODE_THROTTLED") setSentTo(normalizedEmail);
    } finally {
      setSending(false);
    }
  };

  const verify = async (value = code) => {
    if (value.length !== 6 || verifying) return;
    setVerifying(true);
    setError("");
    try {
      await signInWithEmailCode({ email: normalizedEmail, code: value, fullName: fullName.trim(), acceptedTerms });
      onVerified();
    } catch (err) {
      if (err instanceof ApiError && err.details?.code === "EMAIL_CODE_PASSWORD_REQUIRED") setNeedsPassword(true);
      setError(err instanceof ApiError ? err.message : "We couldn't check that code. Please try again.");
      setCode("");
    } finally {
      setVerifying(false);
    }
  };

  return (
    <section aria-labelledby="guest-verify-heading" className="rounded-lg border border-primary/20 bg-primary/5 p-4 space-y-4">
      <div className="flex gap-3">
        <MailCheck className="h-5 w-5 text-primary mt-0.5 shrink-0" aria-hidden="true" />
        <div>
          <h3 id="guest-verify-heading" className="font-medium">Confirm your email to get your tickets</h3>
          <p className="text-sm text-muted-foreground">
            No password needed. We'll email you a 6-digit code, and your tickets will be saved to this address.{" "}
            <Link to={signInPath} className="text-primary hover:underline">Have an account? Sign in</Link>
          </p>
        </div>
      </div>

      {!sentTo ? (
        <>
          <div className="flex items-start gap-3">
            <Checkbox id="guest-terms" checked={acceptedTerms} onCheckedChange={(v) => setAcceptedTerms(v === true)} className="mt-0.5" />
            <Label htmlFor="guest-terms" className="text-sm font-normal leading-snug">
              I agree to the <Link to="/terms" className="text-primary hover:underline">Terms of Service</Link> and{" "}
              <Link to="/privacy" className="text-primary hover:underline">Privacy Policy</Link>.
            </Label>
          </div>
          <Button type="button" className="w-full" onClick={sendCode} disabled={!detailsReady || !acceptedTerms || sending}>
            {sending ? "Sending code…" : "Email me a code"}
          </Button>
          {!detailsReady && <p className="text-xs text-muted-foreground">Add your full name and email above first.</p>}
        </>
      ) : (
        <div className="space-y-3">
          <Label htmlFor="guest-code" className="block text-sm">
            Enter the code we sent to <span className="font-medium">{sentTo}</span>
          </Label>
          <InputOTP
            id="guest-code"
            maxLength={6}
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(value) => setCode(value.replace(/\D/g, ""))}
            onComplete={(value: string) => void verify(value)}
            disabled={verifying}
            aria-describedby={error ? "guest-code-error" : undefined}
          >
            <InputOTPGroup>
              {Array.from({ length: 6 }).map((_, i) => <InputOTPSlot key={i} index={i} />)}
            </InputOTPGroup>
          </InputOTP>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" onClick={() => void verify()} disabled={code.length !== 6 || verifying}>
              {verifying ? "Checking…" : "Verify and continue"}
            </Button>
            <Button type="button" variant="ghost" onClick={sendCode} disabled={resendIn > 0 || sending}>
              {resendIn > 0 ? `Send a new code in ${resendIn}s` : "Send a new code"}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">The code expires in 10 minutes. Check your spam folder if it hasn't arrived.</p>
        </div>
      )}

      {error && (
        <p id="guest-code-error" role="alert" className="text-sm text-destructive">
          {error}{" "}
          {needsPassword && <Link to={signInPath} className="underline">Sign in with your password</Link>}
        </p>
      )}
    </section>
  );
}
