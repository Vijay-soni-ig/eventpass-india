import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useWhatsAppAlerts, type NotificationChannelSettings } from "@/hooks/useNotifications";
import { whatsAppNumber } from "@/lib/notificationChannelGroups";

const CONSENT = "ExhibitTix may send me the alerts I switch on below on WhatsApp. I can turn this off here at any time.";

/** Asks for a number once. Nothing goes out on WhatsApp before this, and turning it off stops it at once. */
export function WhatsAppAlerts({ whatsapp }: { whatsapp: NotificationChannelSettings["whatsapp"] }) {
  const save = useWhatsAppAlerts();
  const [phone, setPhone] = useState("");
  const [error, setError] = useState("");
  const fail = (e: unknown) => setError(e instanceof Error && e.message ? e.message : "Could not save. Try again.");

  if (whatsapp.on) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-4">
        <div>
          <p className="text-sm font-medium">WhatsApp is on</p>
          <p className="text-xs text-muted-foreground">Alerts go to the number ending in {whatsapp.phoneEnding}.</p>
          {error && <p role="alert" className="mt-1 text-xs text-destructive">{error}</p>}
        </div>
        <Button variant="outline" size="sm" disabled={save.isPending} onClick={() => save.mutate({}, { onSuccess: () => toast.success("WhatsApp alerts are off"), onError: fail })}>
          {save.isPending ? "Turning off..." : "Turn off"}
        </Button>
      </div>
    );
  }

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const phoneE164 = whatsAppNumber(phone);
    if (!phoneE164) return setError("Enter a 10-digit mobile number, or one starting with + and the country code.");
    setError("");
    save.mutate({ phoneE164, consentText: CONSENT }, { onSuccess: () => { setPhone(""); toast.success("WhatsApp alerts are on"); }, onError: fail });
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-2 rounded-xl border border-border p-4">
      <Label htmlFor="whatsapp-alerts-number">Get alerts on WhatsApp</Label>
      <div className="flex flex-wrap gap-2">
        <Input id="whatsapp-alerts-number" type="tel" autoComplete="tel" className="max-w-56" value={phone} placeholder="98765 43210"
          aria-invalid={Boolean(error)} aria-describedby={error ? "whatsapp-alerts-error" : "whatsapp-alerts-consent"}
          onChange={(e) => { setPhone(e.target.value); setError(""); }} />
        <Button type="submit" variant="outline" disabled={save.isPending}>{save.isPending ? "Turning on..." : "Turn on"}</Button>
      </div>
      {error && <p id="whatsapp-alerts-error" role="alert" className="text-xs text-destructive">{error}</p>}
      <p id="whatsapp-alerts-consent" className="text-xs text-muted-foreground">{CONSENT}</p>
    </form>
  );
}
