import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth, type AppUser } from "@/hooks/useAuth";
import { api, ApiError } from "@/lib/apiClient";

/** Two steps: password + new address, then the 6-digit code we send to the new address. */
export default function ChangeEmailCard() {
  const { user, replaceUser } = useAuth();
  const [step, setStep] = useState<"form" | "code">("form");
  const [newAddress, setNewAddress] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!user) return null;

  const fail = (err: unknown, fallback: string) => setError(err instanceof ApiError ? err.message : fallback);

  const sendCode = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post("/api/auth/change-email/send", { newEmail: newAddress.trim(), password });
      setStep("code");
      toast.success("We sent a 6-digit code to the new address.");
    } catch (err) {
      fail(err, "We couldn't send a code. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ user: AppUser }>("/api/auth/change-email", { newEmail: newAddress.trim(), password, code: code.trim() });
      replaceUser(res.user);
      setStep("form");
      setNewAddress("");
      setPassword("");
      setCode("");
      toast.success("Your sign-in address was changed.");
    } catch (err) {
      fail(err, "That didn't work. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Change sign-in address</CardTitle>
        <CardDescription>
          Tickets, receipts and notices go to your sign-in address. We send a code to the new address to check it is yours.
          {user.platformRole === "super_admin" ? " Platform administrators can't change it here." : ""}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {step === "form" ? (
          <form onSubmit={sendCode} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="change-address-new">New address</Label>
              <Input id="change-address-new" type="email" autoComplete="off" value={newAddress} onChange={(e) => setNewAddress(e.target.value)} maxLength={254} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="change-address-password">Confirm with your password</Label>
              <Input id="change-address-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <Button type="submit" disabled={busy || user.platformRole === "super_admin"}>{busy ? "Sending..." : "Send code"}</Button>
          </form>
        ) : (
          <form onSubmit={confirm} className="space-y-4">
            <p className="text-sm text-muted-foreground">Enter the 6-digit code we sent to {newAddress.trim()}.</p>
            <div className="space-y-2">
              <Label htmlFor="change-address-code">6-digit code</Label>
              <Input id="change-address-code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} required />
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="flex gap-2">
              <Button type="submit" disabled={busy}>{busy ? "Checking..." : "Change address"}</Button>
              <Button type="button" variant="outline" onClick={() => { setStep("form"); setError(null); }}>Back</Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
