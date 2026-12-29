import { useState, type FormEvent } from "react";
import { MoreHorizontal, Pencil, Plus, Printer, ShoppingBag, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/loading-state";
import { PageHeader } from "@/components/ui/page-header";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMoveOrder, useRemoveItem, useSaveItem, useSaveStallSettings, useSoldOut, useStallOrderList, useStallPlaces, useStallSettings, type StallOrderRow, type StallPlace, type StallSettings } from "@/hooks/exhibitor/useStallOrders";
import type { StallOrderStatus, StallShopItem } from "@/hooks/useStallShop";
import { formatEventDays } from "@/lib/eventDates";
import { formatMoney } from "@/lib/money";
import { startPrintWindow } from "@/lib/printFloorPlan";
import { buildStallShopSignHtml } from "@/lib/printStallSign";

const errorText = (err: unknown) => (err instanceof Error ? err.message : "We couldn't save that. Please try again.");
const placeKey = (place: StallPlace) => `${place.eventId}:${place.exhibitorBusinessId}`;
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

// ---------- Orders ----------
function OrderCard({ order, main, more, busy }: { order: StallOrderRow; main?: { label: string; onClick: () => void }; more: Array<{ label: string; onClick: () => void }>; busy: boolean }) {
  return (
    <li className="flex items-start gap-3 rounded-xl border border-border bg-card p-4">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="break-words font-semibold">{order.number}. {order.customerName}</p>
        <p className="break-words text-sm">{order.lines.map((line) => `${line.quantity} × ${line.name}`).join(", ")}</p>
        <p className="text-sm text-muted-foreground">{formatMoney(order.total)}, {clock(order.createdAt)}</p>
        {order.status === "NEW" && order.saidPaid && <p className="text-sm font-medium text-warning-ink">Says it is paid. Look in your UPI app.</p>}
        {order.status === "CANCELLED" && <p className="text-sm text-muted-foreground">Cancelled</p>}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {main && <Button className="h-11" variant="outline" disabled={busy} onClick={main.onClick} aria-label={`${main.label}, order ${order.number}`}>{main.label}</Button>}
        {more.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="h-11 w-11" aria-label={`More for order ${order.number}`}><MoreHorizontal className="h-4 w-4" aria-hidden="true" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end">{more.map((item) => <DropdownMenuItem key={item.label} onClick={item.onClick}>{item.label}</DropdownMenuItem>)}</DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </li>
  );
}

function OrdersView({ place }: { place: StallPlace }) {
  const { data, isLoading, isError, refetch } = useStallOrderList(place);
  const move = useMoveOrder(place);
  const confirm = useConfirm();
  if (isLoading) return <LoadingState label="Loading your orders..." />;
  if (isError && !data) return <ErrorState description="Couldn't load your orders." onRetry={() => void refetch()} />;
  if (!data) return null;

  const go = (order: StallOrderRow, to: StallOrderStatus) => move.mutate({ id: order.id, from: order.status, to }, { onError: (err) => toast.error(errorText(err)) });
  const cancel = async (order: StallOrderRow) => {
    const description = order.status === "PAID" ? `Give ${formatMoney(order.total)} back to ${order.customerName} yourself, in cash or in your UPI app.` : "The visitor sees that it is cancelled.";
    if (await confirm({ title: `Cancel order ${order.number}?`, description, confirmLabel: "Cancel the order", cancelLabel: "Keep it", destructive: true })) go(order, "CANCELLED");
  };
  const group = (id: string, title: string, rows: StallOrderRow[], card: (order: StallOrderRow) => { main?: { label: string; to: StallOrderStatus }; more: Array<{ label: string; onClick: () => void }> }) => rows.length > 0 && (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="font-semibold">{title} ({rows.length})</h2>
      <ul className="grid gap-3 lg:grid-cols-2">
        {rows.map((order) => { const { main, more } = card(order); return <OrderCard key={order.id} order={order} busy={move.isPending} main={main && { label: main.label, onClick: () => go(order, main.to) }} more={more} />; })}
      </ul>
    </section>
  );

  if (data.waiting.length + data.paid.length + data.done.length === 0) {
    return <EmptyState icon={ShoppingBag} title="No orders yet" description="New orders show up here by themselves." />;
  }
  return (
    <div className="space-y-8">
      {data.sold.orders > 0 && <p className="text-muted-foreground"><span className="font-display text-2xl font-semibold text-foreground tabular-nums">{formatMoney(data.sold.total)}</span> from {data.sold.orders} {data.sold.orders === 1 ? "paid order" : "paid orders"}</p>}
      {group("hand", "To hand over", data.paid, (order) => ({ main: { label: "Handed over", to: "HANDED_OVER" }, more: [{ label: "Not paid after all", onClick: () => go(order, "NEW") }, { label: "Cancel the order", onClick: () => void cancel(order) }] }))}
      {group("wait", "Waiting for money", data.waiting, (order) => ({ main: { label: "Money received", to: "PAID" }, more: [{ label: "Cancel the order", onClick: () => void cancel(order) }] }))}
      {data.done.length > 0 && (
        <details className="border-t border-border pt-4">
          <summary className="cursor-pointer font-medium">Finished orders</summary>
          <ul className="mt-3 grid gap-3 lg:grid-cols-2">{data.done.map((order) => <OrderCard key={order.id} order={order} busy={move.isPending} more={order.status === "HANDED_OVER" ? [{ label: "Not handed over yet", onClick: () => go(order, "PAID") }] : []} />)}</ul>
        </details>
      )}
    </div>
  );
}

// ---------- What you sell ----------
function ItemDialog({ place, item, onClose }: { place: StallPlace; item: StallShopItem | null; onClose: () => void }) {
  const save = useSaveItem(place);
  const [name, setName] = useState(item?.name ?? "");
  const [price, setPrice] = useState(item ? String(item.price) : "");
  const [error, setError] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) { setError("Type what you sell."); return; }
    if (!(Number(price) >= 1)) { setError("Type the price, at least ₹1."); return; }
    save.mutate({ id: item?.id, name: name.trim(), price: Number(price) }, { onSuccess: onClose, onError: (err) => setError(errorText(err)) });
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{item ? "Change this" : "Add something you sell"}</DialogTitle>
          <DialogDescription>The price is what the visitor pays, with any tax included.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-4">
          <div className="space-y-2"><Label htmlFor="item-name">Name</Label><Input id="item-name" maxLength={80} placeholder="For example Clay mug, blue" value={name} onChange={(event) => { setName(event.target.value); setError(""); }} /></div>
          <div className="space-y-2"><Label htmlFor="item-price">Price in ₹</Label><Input id="item-price" type="number" inputMode="decimal" min={1} step="0.01" placeholder="For example 250" value={price} onChange={(event) => { setPrice(event.target.value); setError(""); }} /></div>
          {error && <p role="alert" className="text-sm text-destructive-ink">{error}</p>}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button>
            <Button type="submit" disabled={save.isPending}>{save.isPending ? "Saving..." : item ? "Save" : "Add"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ItemList({ place, shop }: { place: StallPlace; shop: StallSettings }) {
  const soldOut = useSoldOut(place);
  const remove = useRemoveItem(place);
  const confirm = useConfirm();
  const [editing, setEditing] = useState<StallShopItem | "new" | null>(null);
  const failed = { onError: (err: unknown) => { toast.error(errorText(err)); } };
  const askRemove = async (item: StallShopItem) => {
    if (await confirm({ title: `Remove "${item.name}"?`, description: "Visitors no longer see it. Orders already made stay as they are.", confirmLabel: "Remove", destructive: true })) remove.mutate(item.id, failed);
  };
  return (
    <section aria-labelledby="items-title" className="space-y-4 rounded-xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="items-title" className="font-semibold">What you sell</h2>
        {place.canManage && shop.items.length < shop.maxItems && <Button variant={shop.items.length === 0 ? "default" : "outline"} onClick={() => setEditing("new")}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Add</Button>}
      </div>
      {shop.items.length === 0 ? <p className="text-sm text-muted-foreground">Nothing yet. Add what visitors can buy, with its price.</p> : (
        <ul className="divide-y divide-border">
          {shop.items.map((item) => (
            <li key={item.id} className="flex items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="break-words font-medium">{item.name}</p>
                <p className="text-sm text-muted-foreground">{formatMoney(item.price)}{item.soldOut ? ", sold out" : ""}</p>
              </div>
              <Button variant="outline" className="h-11" disabled={soldOut.isPending} aria-label={item.soldOut ? `${item.name} is back` : `${item.name} is sold out`} onClick={() => soldOut.mutate({ id: item.id, soldOut: !item.soldOut }, failed)}>{item.soldOut ? "Back in stock" : "Sold out"}</Button>
              {place.canManage && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="h-11 w-11" aria-label={`More for ${item.name}`}><MoreHorizontal className="h-4 w-4" aria-hidden="true" /></Button></DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => setEditing(item)}><Pencil className="mr-2 h-4 w-4" aria-hidden="true" />Change</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => void askRemove(item)}><Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />Remove</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing && <ItemDialog place={place} item={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </section>
  );
}

function PaySettings({ place, shop }: { place: StallPlace; shop: StallSettings }) {
  const save = useSaveStallSettings(place);
  const [upiId, setUpiId] = useState(shop.upiId ?? "");
  const [payeeName, setPayeeName] = useState(shop.payeeName ?? "");
  const [error, setError] = useState("");
  const changed = upiId.trim() !== (shop.upiId ?? "") || payeeName.trim() !== (shop.payeeName ?? "");
  const store = (open: boolean, done: string) => save.mutate({ open, upiId: upiId.trim(), payeeName: payeeName.trim() }, {
    onSuccess: () => { setError(""); toast.success(done); },
    onError: (err) => setError(errorText(err)),
  });
  return (
    <section aria-labelledby="pay-title" className="space-y-4 rounded-xl border border-border bg-card p-5">
      <div className="space-y-1">
        <h2 id="pay-title" className="font-semibold">Where the money goes</h2>
        <p className="text-sm text-muted-foreground">Visitors pay straight into your UPI account. ExhibitTix takes nothing and doesn't see the payment, so check your UPI app before you hand anything over.</p>
      </div>
      <form noValidate className="space-y-4" onSubmit={(event) => { event.preventDefault(); store(shop.open, "Saved."); }}>
        <div className="space-y-2"><Label htmlFor="shop-upi">Your UPI ID</Label><Input id="shop-upi" autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={100} placeholder="For example yourname@okhdfcbank" value={upiId} disabled={!place.canManage} onChange={(event) => { setUpiId(event.target.value); setError(""); }} /></div>
        <div className="space-y-2"><Label htmlFor="shop-payee">Name on the UPI account</Label><Input id="shop-payee" maxLength={100} value={payeeName} disabled={!place.canManage} onChange={(event) => { setPayeeName(event.target.value); setError(""); }} /></div>
        {error && <p role="alert" className="text-sm text-destructive-ink">{error}</p>}
        {place.canManage && changed && <Button type="submit" variant="outline" disabled={save.isPending}>{save.isPending ? "Saving..." : "Save"}</Button>}
      </form>
      <div className="flex items-center justify-between gap-4 border-t border-border pt-4">
        <div>
          <Label htmlFor="shop-open">Take orders</Label>
          <p className="text-sm text-muted-foreground">{shop.open ? (place.day === "BEFORE" ? "Opens by itself on the first day of the event." : "Visitors can order now.") : "Visitors can't order."}</p>
        </div>
        <Switch id="shop-open" checked={shop.open} disabled={!place.canManage || save.isPending || place.day === "OVER"} onCheckedChange={(open) => store(open, open ? "Visitors can order now." : "Orders are paused.")} />
      </div>
    </section>
  );
}

function SetupView({ place }: { place: StallPlace }) {
  const { data: shop, isLoading, refetch } = useStallSettings(place);
  if (isLoading) return <LoadingState label="Loading your stall..." />;
  if (!shop) return <ErrorState description="Couldn't load your stall." onRetry={() => void refetch()} />;
  const print = () => {
    const page = startPrintWindow();
    if (!page) { toast.error("Your browser blocked the print window. Allow pop-ups for this site and try again."); return; }
    page.print(buildStallShopSignHtml({ eventTitle: place.eventTitle, companyName: place.companyName ?? "Our stall", qrImage: shop.sign.qrImage }));
  };
  return (
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
      <ItemList place={place} shop={shop} />
      <div className="space-y-6">
        <PaySettings key={`${shop.upiId}|${shop.payeeName}`} place={place} shop={shop} />
        {shop.items.length > 0 && shop.upiId && (
          <section aria-labelledby="sign-title" className="flex flex-wrap items-center gap-4 rounded-xl border border-border bg-card p-5">
            <img src={shop.sign.qrImage} alt="QR code of your order sign" className="h-28 w-28 shrink-0 rounded-lg border border-border bg-white p-1" />
            <div className="min-w-0 flex-1 basis-48 space-y-3">
              <h2 id="sign-title" className="font-semibold">Your order sign</h2>
              <p className="text-sm text-muted-foreground">Hang it at the stall. Visitors scan it to see your prices and order.</p>
              <Button onClick={print}><Printer className="mr-2 h-4 w-4" aria-hidden="true" />Print the sign</Button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

/** Selling at the stall: visitors order from the sign and pay the stall's own UPI account. */
export default function StallOrders() {
  const places = useStallPlaces();
  const [picked, setPicked] = useState("");
  const place = places.data?.find((row) => placeKey(row) === picked) ?? places.data?.[0];
  const header = <PageHeader title="Stall orders" description={place ? [place.eventTitle, formatEventDays(place.startDate, place.endDate), place.stallCodes.length > 0 ? `Stall ${place.stallCodes.join(", ")}` : null].filter(Boolean).join(" · ") : undefined} />;

  if (places.isLoading) return <LoadingState label="Loading your stalls..." />;
  if (places.isError) return <ErrorState description="Couldn't load your stalls." onRetry={() => void places.refetch()} />;
  if (!place) return <div className="space-y-6">{header}<EmptyState icon={ShoppingBag} title="Sell at your stall" description="Once your place at an event is confirmed, list what you sell here. Visitors order with their phone and pay your UPI account." /></div>;

  return (
    <div className="space-y-6">
      {header}
      {(places.data?.length ?? 0) > 1 && (
        <div className="max-w-md space-y-2">
          <Label htmlFor="shop-place">Event</Label>
          <Select value={placeKey(place)} onValueChange={setPicked}>
            <SelectTrigger id="shop-place"><SelectValue /></SelectTrigger>
            <SelectContent>{places.data?.map((row) => <SelectItem key={placeKey(row)} value={placeKey(row)}>{row.eventTitle}{row.companyName ? `, ${row.companyName}` : ""}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      )}
      <PlaceTabs key={placeKey(place)} place={place} />
    </div>
  );
}

function PlaceTabs({ place }: { place: StallPlace }) {
  const { data: shop, isLoading } = useStallSettings(place);
  if (isLoading) return <LoadingState label="Loading your stall..." />;
  // A stall that isn't set up yet starts with its list; afterwards the orders come first.
  return (
    <Tabs defaultValue={shop && !shop.open && shop.items.length === 0 ? "sell" : "orders"}>
      <TabsList><TabsTrigger value="orders">Orders</TabsTrigger><TabsTrigger value="sell">Prices and UPI</TabsTrigger></TabsList>
      <TabsContent value="orders" className="mt-6"><OrdersView place={place} /></TabsContent>
      <TabsContent value="sell" className="mt-6"><SetupView place={place} /></TabsContent>
    </Tabs>
  );
}
