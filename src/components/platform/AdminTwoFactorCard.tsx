import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, ApiError } from "@/lib/apiClient";
import { useAuth } from "@/hooks/useAuth";

interface SetupData {
  secret: string;
  qrDataUrl: string;
}

/** Turn the authenticator-app second step on or off for the signed-in super admin. */
export function AdminTwoFactorCard() {
  const { user, replaceUser } = useAuth();
  const [setup, setSetup] = useState<SetupData | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const enabled = user?.twoFactorEnabled === true;

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That didn't work. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const start = () => run(async () => setSetup(await api.post<SetupData>("/api/auth/2fa/setup")));

  const confirm = () =>
    run(async () => {
      const res = await api.post<{ recoveryCodes: string[] }>("/api/auth/2fa/enable", { code: code.trim() });
      setRecoveryCodes(res.recoveryCodes);
      setSetup(null);
      setCode("");
      if (user) replaceUser({ ...user, twoFactorEnabled: true });
      toast.success("Two-factor sign-in is on.");
    });

  const turnOff = () =>
    run(async () => {
      await api.post("/api/auth/2fa/disable", { password, code: code.trim() });
      setPassword("");
      setCode("");
      if (user) replaceUser({ ...user, twoFactorEnabled: false });
      toast.success("Two-factor sign-in is off.");
    });

  const newCodes = () =>
    run(async () => {
      const res = await api.post<{ recoveryCodes: string[] }>("/api/auth/2fa/recovery-codes", { code: code.trim() });
      setRecoveryCodes(res.recoveryCodes);
      setCode("");
    });

  return (
    <div className="bg-card border border-border rounded-xl p-5 space-y-4">
      <div className="flex items-center gap-2">
        <ShieldCheck className="h-5 w-5 text-primary" aria-hidden="true" />
        <h2 className="font-display text-lg">Two-factor sign-in</h2>
      </div>
      <p className="text-sm text-muted-foreground">
        Adds a 6-digit code from an authenticator app (Google Authenticator, Authy, 1Password) after your password. Strongly recommended for administrators.
      </p>

      {recoveryCodes && (
        <div role="status" className="rounded-lg border border-border bg-secondary/40 p-4 space-y-2">
          <p className="text-sm font-medium">Save these recovery codes now. Each works once if you lose your phone. They won't be shown again.</p>
          <ul className="grid grid-cols-2 gap-1 font-mono text-sm">
            {recoveryCodes.map((c) => <li key={c}>{c}</li>)}
          </ul>
          <Button size="sm" variant="outline" onClick={() => setRecoveryCodes(null)}>I've saved them</Button>
        </div>
      )}

      {!enabled && !setup && <Button onClick={start} disabled={busy}>Set up two-factor sign-in</Button>}

      {!enabled && setup && (
        <div className="space-y-3">
          <p className="text-sm">Scan this with your authenticator app, then enter the code it shows.</p>
          <img src={setup.qrDataUrl} alt="QR code to add ExhibitTix to your authenticator app" width={220} height={220} className="rounded border border-border" />
          <p className="text-xs text-muted-foreground">Can't scan? Enter this key by hand: <span className="font-mono">{setup.secret}</span></p>
          <div className="flex items-end gap-2">
            <div className="space-y-1">
              <Label htmlFor="tf-enable-code">6-digit code</Label>
              <Input id="tf-enable-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} className="w-40" />
            </div>
            <Button onClick={confirm} disabled={busy || code.length !== 6}>Turn on</Button>
          </div>
        </div>
      )}

      {enabled && (
        <div className="space-y-3">
          <p className="text-sm font-medium text-success-ink">Two-factor sign-in is on.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="tf-code">Code from your app (or a recovery code)</Label>
              <Input id="tf-code" autoComplete="one-time-code" maxLength={20} value={code} onChange={(e) => setCode(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="tf-password">Password (to turn it off)</Label>
              <Input id="tf-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={newCodes} disabled={busy || code.trim().length < 6}>Get new recovery codes</Button>
            <Button variant="destructive" onClick={turnOff} disabled={busy || code.trim().length < 6 || password.length === 0}>Turn off</Button>
          </div>
        </div>
      )}

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
