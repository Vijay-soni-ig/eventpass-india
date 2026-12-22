import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import { ErrorState } from "@/components/ui/error-state";
import { LoadingState } from "@/components/ui/loading-state";
import { PlatformBreadcrumb } from "@/components/platform/PlatformBreadcrumb";
import { api } from "@/lib/apiClient";
import { formatCurrency } from "@/lib/utils";
import { formatMoney } from "@/lib/money";

interface LookupResult {
  users: Array<{ id: string; email: string; fullName: string | null; phone: string | null; userType: string; platformRole: string | null; suspended: boolean }>;
  tickets: Array<{ id: string; ticketCode: string; status: string; attendeeName: string; attendeeEmail: string; checkedIn: boolean; eventTitle: string; orderId: string; paymentId: string }>;
  orders: Array<{ id: string; status: string; amount: number; paymentId: string; eventTitle: string; buyerEmail: string }>;
  payments: Array<{ id: string; status: string; amount: number; currency: string; provider: string | null; providerPaymentId: string | null; createdAt: string }>;
}

function Group({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  if (count === 0) return null;
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold">{title} <span className="text-muted-foreground font-normal">({count})</span></h2>
      <ul className="bg-card border border-border rounded-xl divide-y divide-border">{children}</ul>
    </section>
  );
}

/** Super Admin: one search box for support. Paste an email, phone, ticket code, order id, payment id or gateway reference. */
export default function PlatformLookup() {
  const [input, setInput] = useState("");
  const [q, setQ] = useState("");
  const { data, isFetching, isError, error } = useQuery({
    queryKey: ["platform-lookup", q],
    queryFn: () => api.get<LookupResult>(`/api/platform/lookup?q=${encodeURIComponent(q)}`),
    enabled: q.length >= 3,
  });
  const empty = data && data.users.length + data.tickets.length + data.orders.length + data.payments.length === 0;

  return (
    <div className="space-y-6">
      <PlatformBreadcrumb page="Find anything" />
      <PageHeader title="Find anything" description="Look up a person, ticket, order or payment from whatever the customer gives you." />
      <form className="flex gap-2 max-w-2xl" onSubmit={(e) => { e.preventDefault(); setQ(input.trim()); }}>
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Email, phone, ticket code, order id, payment id or gateway reference" aria-label="Search for anything" className="pl-9" />
        </div>
        <Button type="submit" disabled={input.trim().length < 3}>Search</Button>
      </form>
      {q.length < 3 ? (
        <p className="text-sm text-muted-foreground">Type at least 3 characters.</p>
      ) : isFetching ? (
        <LoadingState label="Searching..." />
      ) : isError ? (
        <ErrorState description={error instanceof Error ? error.message : "Search failed."} />
      ) : empty ? (
        <p className="text-sm text-muted-foreground">Nothing found for "{q}". Check the spelling, or try the other details the customer has.</p>
      ) : data && (
        <div className="space-y-6">
          <Group title="People" count={data.users.length}>
            {data.users.map((u) => (
              <li key={u.id} className="p-4 text-sm flex flex-wrap items-center gap-2">
                <span className="font-medium">{u.fullName ?? u.email}</span>
                <span className="text-muted-foreground break-all">{u.email}{u.phone ? ` · ${u.phone}` : ""}</span>
                <span className="text-xs rounded-full bg-secondary px-2 py-0.5">{u.platformRole ? "Administrator" : u.userType}</span>
                {u.suspended && <span className="text-xs text-destructive">Suspended</span>}
                {u.userType === "visitor" && !u.platformRole && <Link className="sm:ml-auto text-sm hover:underline" to={`/platform/visitors/${u.id}`}>Open</Link>}
              </li>
            ))}
          </Group>
          <Group title="Tickets" count={data.tickets.length}>
            {data.tickets.map((t) => (
              <li key={t.id} className="p-4 text-sm space-y-0.5">
                <div className="flex flex-wrap items-center gap-2"><span className="font-mono font-medium">{t.ticketCode}</span><StatusBadge status={t.status.toLowerCase()} />{t.checkedIn && <span className="text-xs text-muted-foreground">Checked in</span>}</div>
                <p className="text-xs text-muted-foreground">{t.eventTitle} · {t.attendeeName} · {t.attendeeEmail}</p>
                <p className="text-xs text-muted-foreground font-mono break-all">Order {t.orderId} · Payment {t.paymentId}</p>
              </li>
            ))}
          </Group>
          <Group title="Orders" count={data.orders.length}>
            {data.orders.map((o) => (
              <li key={o.id} className="p-4 text-sm space-y-0.5">
                <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{o.eventTitle}</span><StatusBadge status={o.status.toLowerCase()} /><span>{formatCurrency(o.amount)}</span></div>
                <p className="text-xs text-muted-foreground">{o.buyerEmail}</p>
                <p className="text-xs text-muted-foreground font-mono break-all">Order {o.id} · Payment {o.paymentId}</p>
              </li>
            ))}
          </Group>
          <Group title="Payments" count={data.payments.length}>
            {data.payments.map((p) => (
              <li key={p.id} className="p-4 text-sm space-y-0.5">
                <div className="flex flex-wrap items-center gap-2"><StatusBadge status={p.status} /><span>{formatMoney(p.amount, { currency: p.currency })}</span><span className="text-muted-foreground capitalize">{p.provider ?? ""}</span></div>
                <p className="text-xs text-muted-foreground font-mono break-all">Payment {p.id}{p.providerPaymentId ? ` · Gateway ${p.providerPaymentId}` : ""}</p>
              </li>
            ))}
          </Group>
        </div>
      )}
    </div>
  );
}
