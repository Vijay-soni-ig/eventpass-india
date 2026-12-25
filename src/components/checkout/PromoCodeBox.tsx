import { useEffect, useRef, useState } from "react";
import { Tag, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/apiClient";
import { promoErrorMessage, promoQuoteKey, type PromoQuote } from "@/lib/promoQuote";

type Line = { eventTicketTypeId: string; quantity: number };

/**
 * "Have a promo code?" The server checks the code and prices the order; this box only shows the result.
 * An applied code is quoted again whenever the basket or payment method changes, and dropped if it stops applying.
 */
export function PromoCodeBox({
  lines,
  paymentMethod,
  applied,
  onChange,
  disabled,
}: {
  lines: Line[];
  paymentMethod: "gateway" | "direct";
  applied: PromoQuote | null;
  onChange: (quote: PromoQuote | null) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const quotedKey = useRef<string | null>(null);
  const key = promoQuoteKey(lines, paymentMethod);

  const quote = async (code: string) => {
    setBusy(true);
    setError(null);
    try {
      const result = await api.post<PromoQuote>("/api/event-ticket-orders/checkout/quote", { lines, promoCode: code, paymentMethod: paymentMethod === "direct" ? "direct" : undefined });
      if (result.promoSkipped) {
        // The order's group discount already takes more off than this code; the two never combine.
        quotedKey.current = null;
        onChange(null);
        setOpen(true);
        setError("Your group discount already saves more than this code, so the code was not used.");
        return;
      }
      quotedKey.current = key;
      onChange(result);
      setText("");
    } catch (err) {
      onChange(null);
      setError(promoErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  // The basket or payment method changed under an applied code: price it again.
  useEffect(() => {
    if (applied?.promoCode && quotedKey.current !== null && quotedKey.current !== key && lines.length > 0) void quote(applied.promoCode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (applied?.promoCode) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-lg border border-success/30 bg-success/5 p-3 text-sm" data-testid="promo-applied">
        <span className="flex items-center gap-2"><Tag className="h-4 w-4" aria-hidden="true" /><span><span className="font-medium">{applied.promoCode}</span> applied. You save ₹{applied.discountAmount.toLocaleString("en-IN")}.</span></span>
        <Button type="button" variant="ghost" size="sm" onClick={() => { onChange(null); quotedKey.current = null; }} disabled={disabled || busy} aria-label="Remove promo code"><X className="h-4 w-4" aria-hidden="true" /></Button>
      </div>
    );
  }
  if (!open) {
    return <button type="button" className="text-sm font-medium text-primary underline-offset-4 hover:underline" onClick={() => setOpen(true)}>Have a promo code?</button>;
  }
  return (
    <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); if (text.trim()) void quote(text.trim()); }}>
      <Label htmlFor="promo-code">Promo code</Label>
      <div className="flex gap-2">
        <Input id="promo-code" value={text} onChange={(e) => setText(e.target.value)} maxLength={40} autoComplete="off" autoCapitalize="characters" disabled={disabled || busy} aria-invalid={Boolean(error)} aria-describedby={error ? "promo-code-error" : undefined} />
        <Button type="submit" variant="outline" disabled={disabled || busy || !text.trim()}>{busy ? "Checking…" : "Apply"}</Button>
      </div>
      {error && <p id="promo-code-error" role="alert" className="text-xs text-destructive">{error}</p>}
    </form>
  );
}
