import { useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Minus, Plus, Store } from "lucide-react";
import Header from "@/components/layout/Header";
import SeoHead from "@/components/SeoHead";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/loading-state";
import { useAuth } from "@/hooks/useAuth";
import { readLastOrder, saveLastOrder, useVisitorShop, type StallShopItem, type VisitorShop } from "@/hooks/useStallShop";
import { api, ApiError } from "@/lib/apiClient";
import { formatMoney } from "@/lib/money";

function Row({ item, count, max, onChange }: { item: StallShopItem; count: number; max: number; onChange: (count: number) => void }) {
  return (
    <li className="flex items-center gap-3 py-3">
      <div className="min-w-0 flex-1">
        <p className="break-words font-medium">{item.name}</p>
        <p className="text-sm text-muted-foreground">{formatMoney(item.price)}</p>
      </div>
      {item.soldOut ? <span className="text-sm text-muted-foreground">Sold out</span> : count === 0 ? (
        <Button type="button" variant="outline" className="h-11" aria-label={`Add ${item.name}`} onClick={() => onChange(1)}>Add</Button>
      ) : (
        <div className="flex items-center gap-1" role="group" aria-label={item.name}>
          <Button type="button" size="icon" variant="outline" className="h-11 w-11" aria-label={`One ${item.name} less`} onClick={() => onChange(count - 1)}><Minus className="h-4 w-4" aria-hidden="true" /></Button>
          <span className="w-8 text-center font-semibold tabular-nums" aria-live="polite">{count}</span>
          <Button type="button" size="icon" variant="outline" className="h-11 w-11" aria-label={`One ${item.name} more`} disabled={count >= max} onClick={() => onChange(count + 1)}><Plus className="h-4 w-4" aria-hidden="true" /></Button>
        </div>
      )}
    </li>
  );
}

function OrderForm({ token, shop, reload }: { token: string; shop: VisitorShop; reload: () => Promise<unknown> }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [name, setName] = useState(user?.fullName?.split(" ")[0] ?? "");
  const [error, setError] = useState<{ field: "name" | "order"; text: string } | null>(null);
  const [sending, setSending] = useState(false);
  const request = useRef({ of: "", key: "" });

  const chosen = shop.items.filter((item) => !item.soldOut && (counts[item.id] ?? 0) > 0);
  const total = chosen.reduce((sum, item) => sum + Math.round(item.price * 100) * counts[item.id], 0) / 100;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (sending || chosen.length === 0) return;
    if (!name.trim()) { setError({ field: "name", text: "Type your name, so the stall can call you." }); return; }
    const lines = chosen.map((item) => ({ itemId: item.id, price: item.price, quantity: counts[item.id] }));
    // Trying again after a lost connection sends the same key, so it stays one order.
    const of = JSON.stringify([lines, name.trim()]);
    if (request.current.of !== of) request.current = { of, key: crypto.randomUUID() };
    setSending(true);
    setError(null);
    try {
      const { orderId } = await api.post<{ orderId: string }>(`/api/stall-shop/${encodeURIComponent(token)}/orders`, { requestKey: request.current.key, name: name.trim(), lines });
      saveLastOrder(token, orderId);
      navigate(`/stall/order/${orderId}`);
    } catch (err) {
      setSending(false);
      setError({ field: "order", text: err instanceof ApiError ? err.message : "No internet connection right now. Please try again." });
      if (err instanceof ApiError && err.status === 409) void reload();
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="space-y-6">
      <ul className="divide-y divide-border rounded-xl border border-border bg-card px-4" aria-label="What this stall sells">
        {shop.items.map((item) => <Row key={item.id} item={item} count={counts[item.id] ?? 0} max={shop.limits.quantity} onChange={(count) => { setCounts((all) => ({ ...all, [item.id]: count })); setError(null); }} />)}
      </ul>
      {chosen.length > 0 && (
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="order-name">Your name</Label>
            <Input id="order-name" autoComplete="given-name" maxLength={40} value={name} onChange={(event) => { setName(event.target.value); setError(null); }} aria-invalid={error?.field === "name"} aria-describedby={error?.field === "name" ? "order-problem" : undefined} />
          </div>
          {error && <p id="order-problem" role="alert" className="text-sm text-destructive-ink">{error.text}</p>}
          <Button type="submit" size="lg" className="w-full" disabled={sending}>{sending ? "Sending..." : `Order for ${formatMoney(total)}`}</Button>
        </div>
      )}
      <p className="text-sm text-muted-foreground">You buy from {shop.companyName} and pay them directly. Ask the stall for the bill, an exchange or your money back.</p>
    </form>
  );
}

/** Where the "Order here" sign of a stall leads: its price list, without a login. */
export default function StallShop() {
  const { token } = useParams();
  const { data: shop, error, isLoading, refetch } = useVisitorShop(token);
  const last = token ? readLastOrder(token) : null;
  const gone = error instanceof ApiError && error.status === 404;

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SeoHead title={shop ? `Order at ${shop.companyName} | ExhibitTix` : "Order at a stall | ExhibitTix"} robots="noindex, nofollow" />
      <Header />
      <main className="container mx-auto w-full max-w-lg flex-1 space-y-6 px-4 py-8">
        {isLoading && <LoadingState label="Opening the stall..." />}
        {gone && <EmptyState icon={Store} title="No orders here" description="This sign is not in use. Please ask at the stall." />}
        {error && !gone && !shop && <ErrorState description="We couldn't open this stall. Halls often have a weak signal." onRetry={() => void refetch()} />}
        {shop && token && (
          <>
            <div className="space-y-1">
              <h1 className="break-words font-display text-2xl font-semibold">{shop.companyName}</h1>
              <p className="text-muted-foreground">{[shop.eventTitle, shop.stallCodes.length > 0 ? `Stall ${shop.stallCodes.join(", ")}` : null].filter(Boolean).join(" · ")}</p>
            </div>
            {last && <Link to={`/stall/order/${last.id}`} className="inline-flex min-h-11 items-center font-medium text-primary hover:underline">Open your last order</Link>}
            {shop.selling
              ? <OrderForm token={token} shop={shop} reload={refetch} />
              : <EmptyState icon={Store} title={shop.day === "BEFORE" ? "Orders open when the event starts" : shop.day === "OVER" ? "This event is over" : "No orders right now"} description={shop.day === "TODAY" ? "The stall has paused orders on the phone. Please ask at the stall." : "Orders are possible on the days of the event."} />}
          </>
        )}
      </main>
    </div>
  );
}
