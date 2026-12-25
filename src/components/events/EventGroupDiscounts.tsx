import { useEffect, useState } from "react";
import { Plus, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ErrorState } from "@/components/ui/error-state";
import { LoadingState } from "@/components/ui/loading-state";
import { useEventGroupDiscounts, useSaveEventGroupDiscounts, type GroupDiscountTier } from "@/hooks/useEventPromoCodes";
import { ApiError } from "@/lib/apiClient";
import { buildGroupTiers, formatPercent, type GroupTierRow as Row } from "@/lib/groupDiscount";

const MAX_TIERS = 5;

function toRows(tiers: GroupDiscountTier[]): Row[] {
  return tiers.map((tier) => ({ minQuantity: String(tier.minQuantity), percentOff: String(tier.percentOff) }));
}

/**
 * Automatic discounts for buying several tickets in one order ("5 or more tickets, 10% off").
 * Buyers need no code. They never combine with a promo code: the buyer gets whichever saves more.
 */
export default function EventGroupDiscounts({ eventId, canEdit }: { eventId: string; canEdit: boolean }) {
  const query = useEventGroupDiscounts(eventId);
  const save = useSaveEventGroupDiscounts(eventId);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (query.data && rows === null) setRows(toRows(query.data));
  }, [query.data, rows]);

  const editing = rows !== null && JSON.stringify(rows) !== JSON.stringify(toRows(query.data ?? []));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!rows) return;
    const built = buildGroupTiers(rows);
    if ("message" in built) { setError(built.message); return; }
    setError(null);
    try {
      const saved = await save.mutateAsync(built.tiers);
      setRows(toRows(saved));
      toast.success(saved.length === 0 ? "Group discounts turned off" : "Group discounts saved");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Group discounts could not be saved");
    }
  };

  const setRow = (index: number, patch: Partial<Row>) => setRows((current) => (current ?? []).map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const moduleOff = query.error instanceof ApiError && query.error.status === 409;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg"><Users className="h-4 w-4" aria-hidden="true" />Group discounts</CardTitle>
        <p className="text-sm text-muted-foreground">Take a percentage off when someone buys several tickets in one order. Buyers need no code. A group discount and a promo code are never combined; the buyer gets whichever saves more.</p>
      </CardHeader>
      <CardContent className="space-y-4">
        {query.isLoading || (query.data && rows === null) ? <LoadingState label="Loading group discounts..." />
          : moduleOff ? <p className="text-sm text-muted-foreground">Group discounts need Ticketing. Turn it on for this event first.</p>
          : query.isError ? <ErrorState title="Couldn't load group discounts" onRetry={() => query.refetch()} />
          : !canEdit ? (
            (query.data ?? []).length === 0
              ? <p className="text-sm text-muted-foreground">No group discounts.</p>
              : <ul className="space-y-1 text-sm">{(query.data ?? []).map((tier) => <li key={tier.minQuantity}>{tier.minQuantity}+ tickets: {formatPercent(tier.percentOff)} off</li>)}</ul>
          ) : (
            <form onSubmit={submit} className="space-y-3" noValidate>
              {(rows ?? []).length === 0 && <p className="text-sm text-muted-foreground">No group discounts yet. Add one, for example 10% off 5 or more tickets.</p>}
              {(rows ?? []).map((row, index) => (
                <div key={index} className="flex flex-wrap items-end gap-3">
                  <div>
                    <Label htmlFor={`group-min-${index}`}>Tickets in one order</Label>
                    <Input id={`group-min-${index}`} className="mt-2 w-36" inputMode="numeric" value={row.minQuantity} onChange={(e) => setRow(index, { minQuantity: e.target.value })} placeholder="5" />
                  </div>
                  <div>
                    <Label htmlFor={`group-percent-${index}`}>Percent off</Label>
                    <Input id={`group-percent-${index}`} className="mt-2 w-36" inputMode="decimal" value={row.percentOff} onChange={(e) => setRow(index, { percentOff: e.target.value })} placeholder="10" />
                  </div>
                  <Button type="button" variant="ghost" size="icon" onClick={() => setRows((current) => (current ?? []).filter((_, i) => i !== index))} aria-label={`Remove group discount ${index + 1}`} disabled={save.isPending}>
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
              ))}
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              <div className="flex flex-wrap gap-2">
                {(rows ?? []).length < MAX_TIERS && (
                  <Button type="button" variant="outline" size="sm" onClick={() => setRows((current) => [...(current ?? []), { minQuantity: "", percentOff: "" }])} disabled={save.isPending}>
                    <Plus className="mr-1 h-4 w-4" aria-hidden="true" />Add group discount
                  </Button>
                )}
                {editing && <Button type="submit" size="sm" disabled={save.isPending}>{save.isPending ? "Saving…" : "Save group discounts"}</Button>}
                {editing && <Button type="button" variant="ghost" size="sm" onClick={() => { setRows(toRows(query.data ?? [])); setError(null); }} disabled={save.isPending}>Cancel</Button>}
              </div>
            </form>
          )}
      </CardContent>
    </Card>
  );
}
