import { useState } from "react";
import { Tag } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ErrorState } from "@/components/ui/error-state";
import { LoadingState } from "@/components/ui/loading-state";
import { useCreateEventPromoCode, useEventPromoCodes, useUpdateEventPromoCode } from "@/hooks/useEventPromoCodes";
import { ApiError } from "@/lib/apiClient";
import { buildPromoPayload, describeDiscount, describeUses, promoState, type PromoFormInput } from "@/lib/promoCodeForm";
import { formatShortDate } from "@/lib/dateFormat";

const EMPTY: PromoFormInput = { code: "", discountType: "PERCENT", value: "", limit: "", expires: "" };

/** Promo codes for one event's tickets: a short list and a short form. Visitors enter a code at checkout; the server prices it. */
export default function EventPromoCodes({ eventId, canEdit }: { eventId: string; canEdit: boolean }) {
  const query = useEventPromoCodes(eventId);
  const create = useCreateEventPromoCode(eventId);
  const update = useUpdateEventPromoCode(eventId);
  const [form, setForm] = useState<PromoFormInput>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const built = buildPromoPayload(form);
    if ("message" in built) { setError(built.message); return; }
    setError(null);
    try {
      const promo = await create.mutateAsync(built.payload);
      toast.success(`Code ${promo.code} created`);
      setForm(EMPTY);
      setAdding(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "The code could not be created");
    }
  };

  const toggle = async (id: string, active: boolean) => {
    try { await update.mutateAsync({ id, active }); } catch (err) { toast.error("Could not update the code", { description: err instanceof ApiError ? err.message : undefined }); }
  };

  const promos = query.data ?? [];
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between space-y-0">
        <CardTitle className="flex items-center gap-2 text-lg"><Tag className="h-4 w-4" aria-hidden="true" />Promo codes</CardTitle>
        {canEdit && !adding && <Button variant="outline" size="sm" onClick={() => setAdding(true)}>New code</Button>}
      </CardHeader>
      <CardContent className="space-y-4">
        {adding && canEdit && (
          <form onSubmit={submit} className="grid gap-4 rounded-lg border p-4 sm:grid-cols-2" noValidate>
            <div><Label htmlFor="promo-new-code">Code</Label><Input id="promo-new-code" className="mt-2 uppercase" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} maxLength={32} placeholder="EARLYBIRD" autoComplete="off" /></div>
            <div>
              <Label htmlFor="promo-new-type">Discount type</Label>
              <select id="promo-new-type" className="mt-2 flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={form.discountType} onChange={(e) => setForm({ ...form, discountType: e.target.value as "PERCENT" | "FIXED" })}>
                <option value="PERCENT">Percent off</option>
                <option value="FIXED">Rupees off the order</option>
              </select>
            </div>
            <div><Label htmlFor="promo-new-value">{form.discountType === "PERCENT" ? "Percent (1 to 100)" : "Amount in ₹"}</Label><Input id="promo-new-value" className="mt-2" inputMode="decimal" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} /></div>
            <div><Label htmlFor="promo-new-limit">Total uses <span className="text-muted-foreground">(optional)</span></Label><Input id="promo-new-limit" className="mt-2" inputMode="numeric" value={form.limit} onChange={(e) => setForm({ ...form, limit: e.target.value })} placeholder="No limit" /></div>
            <div><Label htmlFor="promo-new-expires">Last day <span className="text-muted-foreground">(optional)</span></Label><Input id="promo-new-expires" type="date" className="mt-2" value={form.expires} onChange={(e) => setForm({ ...form, expires: e.target.value })} /></div>
            <p className="self-end text-xs text-muted-foreground">Each buyer can use a code once. A fixed amount never takes an order below ₹0.</p>
            {error && <p role="alert" className="text-sm text-destructive sm:col-span-2">{error}</p>}
            <div className="flex gap-2 sm:col-span-2">
              <Button type="submit" disabled={create.isPending}>{create.isPending ? "Creating…" : "Create code"}</Button>
              <Button type="button" variant="ghost" onClick={() => { setAdding(false); setError(null); setForm(EMPTY); }} disabled={create.isPending}>Cancel</Button>
            </div>
          </form>
        )}
        {query.isLoading ? <LoadingState label="Loading promo codes..." />
          : query.isError ? <ErrorState title="Couldn't load promo codes" onRetry={() => query.refetch()} />
          : promos.length === 0 ? <p className="text-sm text-muted-foreground">No promo codes yet. Add one to run an early-bird or partner offer.</p>
          : (
            <ul className="divide-y rounded-lg border">
              {promos.map((promo) => {
                const state = promoState(promo);
                return (
                  <li key={promo.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2"><span className="font-mono font-semibold">{promo.code}</span><Badge variant={state.usable ? "default" : "secondary"}>{state.label}</Badge></p>
                      <p className="text-sm text-muted-foreground">{describeDiscount(promo)} · {describeUses(promo)}{promo.expiresAt ? ` · until ${formatShortDate(promo.expiresAt)}` : ""}</p>
                    </div>
                    {canEdit && (
                      <div className="flex items-center gap-2">
                        <Switch id={`promo-active-${promo.id}`} checked={promo.active} disabled={update.isPending} onCheckedChange={(checked) => toggle(promo.id, checked)} aria-label={`Accept code ${promo.code}`} />
                        <Label htmlFor={`promo-active-${promo.id}`} className="text-sm">Accepting</Label>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
      </CardContent>
    </Card>
  );
}
