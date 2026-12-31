import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Check, Gift, Pause, Undo2, X } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { useBannerRateCard, usePlatformBanners, useRefundBanner, useReviewBanner, useSaveBannerRates, type BannerFilter, type PlatformBanner } from "@/hooks/platform/useHomepageBanners";
import type { BannerStatus, SlotRate } from "@/hooks/organizer/usePromotions";
import { formatDateTime, formatShortDate } from "@/lib/dateFormat";
import { formatCurrency, resolveAssetUrl } from "@/lib/utils";

const FILTERS: Array<{ value: BannerFilter; label: string }> = [
  { value: "PENDING", label: "Waiting" },
  { value: "AWAITING_PAYMENT", label: "Awaiting payment" },
  { value: "APPROVED", label: "Confirmed" },
  { value: "PAUSED", label: "Paused" },
  { value: "REJECTED", label: "Not approved" },
  { value: "EXPIRED", label: "Expired" },
  { value: "REFUNDED", label: "Refunded" },
  { value: "WITHDRAWN", label: "Withdrawn" },
  { value: "ALL", label: "All" },
];

const STATUS_LABEL: Record<BannerStatus, string> = {
  PENDING: "waiting for review",
  AWAITING_PAYMENT: "awaiting payment",
  APPROVED: "confirmed",
  REJECTED: "not approved",
  PAUSED: "paused",
  WITHDRAWN: "withdrawn",
  EXPIRED: "payment time passed",
  REFUNDED: "refunded",
};

const isoDay = (value: string) => value.slice(0, 10);

function RateCard() {
  const { data, isLoading, isError, refetch } = useBannerRateCard();
  const save = useSaveBannerRates();
  const [draft, setDraft] = useState<Array<{ slot: number; perDayAllIndia: string; perDayCity: string }>>([]);

  useEffect(() => {
    if (data) setDraft(data.rates.map((r) => ({ slot: r.slot, perDayAllIndia: String(r.perDayAllIndia), perDayCity: String(r.perDayCity) })));
  }, [data]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (draft.some((row) => row.perDayAllIndia.trim() === "" || row.perDayCity.trim() === "")) return toast.error("Enter a price in every box. Type 0 only if the spot is free.");
    const rates: SlotRate[] = draft.map((row) => ({ slot: row.slot, perDayAllIndia: Number(row.perDayAllIndia), perDayCity: Number(row.perDayCity) }));
    if (rates.some((r) => !Number.isFinite(r.perDayAllIndia) || !Number.isFinite(r.perDayCity) || r.perDayAllIndia < 0 || r.perDayCity < 0)) {
      return toast.error("Prices must be zero or more.");
    }
    save.mutate(rates, {
      onSuccess: () => toast.success("Prices saved. They apply to new requests; existing quotes don't change."),
      onError: (err) => toast.error(err instanceof Error ? err.message : "Could not save the prices."),
    });
  }

  const set = (slot: number, key: "perDayAllIndia" | "perDayCity", value: string) => setDraft((rows) => rows.map((r) => (r.slot === slot ? { ...r, [key]: value } : r)));

  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2" className="text-base">
          Prices per day
        </CardTitle>
        <CardDescription>What an organizer pays for each position. Position 1 is the first picture. A banner for one city costs less than one for all of India. Changing a price never changes a quote already given.</CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <LoadingState label="Loading prices..." />
        ) : isError ? (
          <ErrorState description="Couldn't load the prices." onRetry={() => refetch()} />
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[28rem] text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted-foreground">
                    <th scope="col" className="pb-2 pr-4 font-medium">
                      Position
                    </th>
                    <th scope="col" className="pb-2 pr-4 font-medium">
                      All of India (₹/day)
                    </th>
                    <th scope="col" className="pb-2 font-medium">
                      One city (₹/day)
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {draft.map((row) => (
                    <tr key={row.slot}>
                      <th scope="row" className="py-1 pr-4 text-left font-medium">
                        {row.slot}
                      </th>
                      <td className="py-1 pr-4">
                        <Input aria-label={`Position ${row.slot}, all of India, rupees per day`} type="number" min={0} step="1" inputMode="numeric" value={row.perDayAllIndia} onChange={(e) => set(row.slot, "perDayAllIndia", e.target.value)} />
                      </td>
                      <td className="py-1">
                        <Input aria-label={`Position ${row.slot}, one city, rupees per day`} type="number" min={0} step="1" inputMode="numeric" value={row.perDayCity} onChange={(e) => set(row.slot, "perDayCity", e.target.value)} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Button type="submit" size="sm" disabled={save.isPending}>
              {save.isPending ? "Saving..." : "Save prices"}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

function BannerCard({ banner }: { banner: PlatformBanner }) {
  const review = useReviewBanner();
  const refund = useRefundBanner();
  const [startsOn, setStartsOn] = useState(isoDay(banner.startsAt));
  const [endsOn, setEndsOn] = useState(isoDay(banner.endsAt));
  const [order, setOrder] = useState(String(banner.sortOrder));
  const [slot, setSlot] = useState(banner.slot === null ? "" : String(banner.slot));
  const [city, setCity] = useState(banner.targetCity ?? "");
  const [note, setNote] = useState(banner.reviewNote ?? "");
  const [refundOpen, setRefundOpen] = useState(false);
  const [refundNote, setRefundNote] = useState("");
  const eventPublic = banner.event.status === "PUBLISHED" && banner.event.visibility === "public" && !banner.event.archivedAt;
  const locked = banner.status === "WITHDRAWN" || banner.status === "REFUNDED";
  const paid = banner.paidAt !== null;
  // What the organizer paid for can't be changed after payment.
  const placementLocked = locked || paid;
  const refundable = paid && banner.status !== "REFUNDED" && banner.amount > 0;
  const refundStarted = (banner.payment?.refundedAmount ?? 0) > 0 || banner.payment?.status === "refunded";

  function act(status: "APPROVED" | "REJECTED" | "PAUSED", options: { complimentary?: boolean } = {}) {
    const sortOrder = Number(order);
    const body: Parameters<typeof review.mutate>[0] = { id: banner.id, status, reviewNote: note.trim() || null };
    if (!placementLocked) {
      body.startsOn = startsOn;
      body.endsOn = endsOn;
      if (slot && Number(slot) !== banner.slot) body.slot = Number(slot);
      if (city.trim() !== (banner.targetCity ?? "")) body.city = city.trim() || null;
    }
    if (banner.slot === null) body.sortOrder = Number.isInteger(sortOrder) && sortOrder >= 0 ? sortOrder : 0;
    if (options.complimentary) body.complimentary = true;
    review.mutate(body, {
      onSuccess: (updated) =>
        toast.success(
          status === "APPROVED"
            ? updated.status === "AWAITING_PAYMENT"
              ? "Approved. The organizer can now pay; the position is held for them."
              : "Approved."
            : status === "PAUSED"
              ? "Banner paused."
              : "Banner not approved.",
        ),
      onError: (err) => toast.error(err instanceof Error ? err.message : "Could not update the banner."),
    });
  }

  const priced = banner.slot !== null && banner.amount > 0 && !banner.complimentary && !paid;
  const needsApproval = ["PENDING", "REJECTED", "EXPIRED"].includes(banner.status);

  return (
    <li className="overflow-hidden rounded-xl border border-border bg-card">
      <img src={resolveAssetUrl(banner.imageUrl)} alt={banner.altText || banner.event.title} className="aspect-[16/6] w-full bg-muted object-cover" loading="lazy" />
      <div className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate font-semibold">{banner.event.title}</p>
            <p className="truncate text-sm text-muted-foreground">{banner.organizer.name}</p>
          </div>
          <Badge variant={banner.status === "APPROVED" ? "success" : banner.status === "REJECTED" ? "destructive" : "secondary"}>{STATUS_LABEL[banner.status]}</Badge>
        </div>

        {banner.slot !== null && (
          <p className="text-sm">
            <span className="font-medium">
              Position {banner.slot}, {banner.targetCity ?? "all of India"}
            </span>
            <span className="text-muted-foreground">
              {" · "}
              {banner.complimentary ? "fee waived" : `${formatCurrency(banner.amount)} for ${banner.days} day${banner.days === 1 ? "" : "s"}`}
              {paid ? ` · paid ${formatDateTime(banner.paidAt)}` : ""}
              {banner.status === "AWAITING_PAYMENT" && banner.payBy ? ` · pay by ${formatDateTime(banner.payBy)}` : ""}
              {banner.refundedAt ? ` · refunded ${formatShortDate(banner.refundedAt)}` : ""}
            </span>
          </p>
        )}
        {!eventPublic && (
          <p role="status" className="rounded-md bg-warning/10 px-3 py-2 text-sm text-warning-ink">
            This event is not public and published right now, so the banner can't be approved or shown.
          </p>
        )}
        {banner.requestNote && (
          <p className="rounded-md bg-muted px-3 py-2 text-sm">
            <span className="font-medium">Organizer's note: </span>
            {banner.requestNote}
          </p>
        )}

        <div className="grid gap-3 sm:grid-cols-4">
          <div className="space-y-1">
            <Label htmlFor={`start-${banner.id}`} className="text-xs">
              First day
            </Label>
            <Input id={`start-${banner.id}`} type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} disabled={placementLocked} />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`end-${banner.id}`} className="text-xs">
              Last day
            </Label>
            <Input id={`end-${banner.id}`} type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} disabled={placementLocked} />
          </div>
          {banner.slot !== null ? (
            <>
              <div className="space-y-1">
                <Label htmlFor={`slot-${banner.id}`} className="text-xs">
                  Position
                </Label>
                <Select value={slot} onValueChange={setSlot} disabled={placementLocked}>
                  <SelectTrigger id={`slot-${banner.id}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <SelectItem key={n} value={String(n)}>
                        {n}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor={`city-${banner.id}`} className="text-xs">
                  City (blank = all India)
                </Label>
                <Input id={`city-${banner.id}`} maxLength={120} value={city} onChange={(e) => setCity(e.target.value)} disabled={placementLocked} />
              </div>
            </>
          ) : (
            <div className="space-y-1">
              <Label htmlFor={`order-${banner.id}`} className="text-xs">
                Order (0 = first)
              </Label>
              <Input id={`order-${banner.id}`} type="number" min={0} max={1000} value={order} onChange={(e) => setOrder(e.target.value)} disabled={locked} />
            </div>
          )}
        </div>
        <div className="space-y-1">
          <Label htmlFor={`note-${banner.id}`} className="text-xs">
            Note to the organizer (they see this)
          </Label>
          <Input id={`note-${banner.id}`} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} disabled={locked} placeholder="e.g. Please resend with a sharper picture" />
        </div>

        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => act("APPROVED")} disabled={review.isPending || locked || !eventPublic || banner.status === "AWAITING_PAYMENT"}>
            <Check className="mr-1 h-4 w-4" />
            {banner.status === "APPROVED" ? "Save changes" : priced && needsApproval ? "Approve, ask for payment" : "Approve"}
          </Button>
          {priced && needsApproval && (
            <Button size="sm" variant="outline" onClick={() => act("APPROVED", { complimentary: true })} disabled={review.isPending || !eventPublic || !note.trim()} title={note.trim() ? undefined : "Add a note saying why the fee is waived"}>
              <Gift className="mr-1 h-4 w-4" />
              Approve, waive the fee
            </Button>
          )}
          {(banner.status === "APPROVED" || banner.status === "AWAITING_PAYMENT") && (
            <Button size="sm" variant="outline" onClick={() => act("PAUSED")} disabled={review.isPending}>
              <Pause className="mr-1 h-4 w-4" />
              Pause
            </Button>
          )}
          {banner.status !== "REJECTED" && !locked && !paid && (
            <Button size="sm" variant="outline" onClick={() => act("REJECTED")} disabled={review.isPending}>
              <X className="mr-1 h-4 w-4" />
              Don't approve
            </Button>
          )}
          {refundable && !refundStarted && (
            <Button size="sm" variant="outline" onClick={() => setRefundOpen(true)} disabled={refund.isPending}>
              <Undo2 className="mr-1 h-4 w-4" />
              Refund {formatCurrency(banner.amount)}
            </Button>
          )}
        </div>
        {priced && needsApproval && <p className="text-xs text-muted-foreground">Approving holds the position and asks the organizer to pay within 48 hours. It goes live on its first day once paid. To waive the fee, write the reason in the note first.</p>}
        <p className="text-xs text-muted-foreground">
          Requested {formatShortDate(banner.createdAt)}
          {banner.reviewedAt ? ` · reviewed ${formatShortDate(banner.reviewedAt)}` : ""}
        </p>
      </div>

      <AlertDialog open={refundOpen} onOpenChange={(open) => !open && !refund.isPending && setRefundOpen(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Refund this banner?</AlertDialogTitle>
            <AlertDialogDescription>
              The whole {formatCurrency(banner.amount)} goes back to {banner.organizer.name}, and the banner stops showing. This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1">
            <Label htmlFor={`refund-note-${banner.id}`} className="text-xs">
              Reason (kept in the record)
            </Label>
            <Input id={`refund-note-${banner.id}`} maxLength={1000} value={refundNote} onChange={(e) => setRefundNote(e.target.value)} />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={refund.isPending}>Keep it</AlertDialogCancel>
            <AlertDialogAction
              disabled={refund.isPending || refundNote.trim().length < 3}
              onClick={(e) => {
                e.preventDefault();
                refund.mutate(
                  { id: banner.id, reasonNote: refundNote.trim() },
                  {
                    onSuccess: () => {
                      toast.success("Refund started. The banner has stopped showing.");
                      setRefundOpen(false);
                    },
                    onError: (err) => toast.error(err instanceof Error ? err.message : "Could not start the refund."),
                  },
                );
              }}
            >
              {refund.isPending ? "Working..." : "Refund in full"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}

export default function HomepageBanners() {
  const [filter, setFilter] = useState<BannerFilter>("PENDING");
  const { data, isLoading, isError, refetch } = usePlatformBanners(filter);

  return (
    <div className="space-y-6">
      <PageHeader title="Homepage banners" description="Review the pictures organizers book for the homepage banner, set the prices and refund when needed." />

      <RateCard />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={filter} onValueChange={(v) => setFilter(v as BannerFilter)}>
          <TabsList className="h-auto flex-wrap justify-start">
            {FILTERS.map((f) => (
              <TabsTrigger key={f.value} value={f.value} aria-controls={undefined}>
                {f.label}
                {f.value === "PENDING" && data ? ` (${data.pending})` : ""}
                {f.value === "AWAITING_PAYMENT" && data ? ` (${data.awaitingPayment})` : ""}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        {data && (
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {data.live} live right now · {formatCurrency(data.revenue)} collected for banners
          </p>
        )}
      </div>

      {isLoading ? (
        <LoadingState label="Loading banners..." />
      ) : isError ? (
        <ErrorState description="Couldn't load the banners." onRetry={() => refetch()} />
      ) : !data || data.banners.length === 0 ? (
        <EmptyState title="Nothing here" description={filter === "PENDING" ? "No requests are waiting for review." : "No banners with this status."} />
      ) : (
        <ul className="grid gap-4 xl:grid-cols-2">
          {data.banners.map((b) => (
            <BannerCard key={b.id} banner={b} />
          ))}
        </ul>
      )}
    </div>
  );
}
