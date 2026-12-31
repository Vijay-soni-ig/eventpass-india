import { SectionTabs } from "@/components/organizer/SectionTabs";
import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CreditCard, ImagePlus, Megaphone, Plus, Undo2 } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { FeaturedListingSection } from "@/components/organizer/FeaturedListingSection";
import { PaymentGatewayDialog } from "@/components/payments/PaymentGatewayDialog";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import {
  refreshPromotions,
  useBannerRates,
  usePayBanner,
  usePromotableEvents,
  usePromotions,
  useRequestBanner,
  useWithdrawBanner,
  type BannerCheckout,
  type BannerStatus,
  type PromotionBanner,
} from "@/hooks/organizer/usePromotions";
import { BANNER_MAX_BYTES, BANNER_RECOMMENDED, bannerFileProblem, bannerSizeProblem, readImageSize } from "@/lib/bannerImage";
import { PRIMARY_CITIES } from "@/lib/discovery";
import { formatDateTime, formatShortDate } from "@/lib/dateFormat";
import { formatCurrency, cn, resolveAssetUrl } from "@/lib/utils";
import { confirmedBannerTiming, groupBanners, type BannerGroup } from "@/lib/bannerList";

const GROUP_TITLE: Record<BannerGroup, string> = {
  action: "Needs your action",
  current: "Current bookings",
  past: "Past bookings",
};

const STATUS_COPY: Record<BannerStatus, { label: string; variant: "secondary" | "success" | "destructive" | "outline" | "warning"; hint: string }> = {
  PENDING: { label: "Waiting for review", variant: "secondary", hint: "We check the picture within a couple of working days. You pay only after it is approved." },
  AWAITING_PAYMENT: { label: "Approved, pay to confirm", variant: "warning", hint: "Your position is held for you until the time below. It goes live on the first day once you pay." },
  APPROVED: { label: "Confirmed", variant: "success", hint: "Shows on the homepage during its dates, while your event is public." },
  REJECTED: { label: "Not approved", variant: "destructive", hint: "See the note below, then send a new request. Nothing was charged." },
  PAUSED: { label: "Paused", variant: "outline", hint: "Temporarily off the homepage." },
  WITHDRAWN: { label: "Withdrawn", variant: "outline", hint: "You withdrew this request." },
  EXPIRED: { label: "Payment time passed", variant: "outline", hint: "The position was released. Send a new request to book it again." },
  REFUNDED: { label: "Refunded", variant: "outline", hint: "The fee was returned in full." },
};

const POSITION_NAME = ["First picture", "Second picture", "Third picture", "Fourth picture", "Fifth picture"];

const addDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

const ALL_INDIA = "all";
const CITY_OPTIONS = PRIMARY_CITIES.map((name) => ({ value: name, label: name }));

function RequestDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { data: events = [], isLoading } = usePromotableEvents(open);
  const request = useRequestBanner();
  const [eventId, setEventId] = useState("");
  const [startsOn, setStartsOn] = useState("");
  const [endsOn, setEndsOn] = useState("");
  const [audience, setAudience] = useState<typeof ALL_INDIA | "city">(ALL_INDIA);
  const [city, setCity] = useState("");
  const [slot, setSlot] = useState<number | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [imageProblem, setImageProblem] = useState("");
  const [altText, setAltText] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  const audienceCity = audience === "city" ? city : "";
  const rates = useBannerRates({ startsOn, endsOn, city: audienceCity }, open);
  const minLead = rates.data?.minLeadDays ?? 3;
  const earliest = addDays(minLead);

  useEffect(() => {
    if (!open) return;
    setEventId("");
    setStartsOn(addDays(minLead));
    setEndsOn("");
    setAudience(ALL_INDIA);
    setCity("");
    setSlot(null);
    setFile(null);
    setPreview(null);
    setImageProblem("");
    setAltText("");
    setNote("");
    setError("");
    // Only when the dialog opens; the lead time arrives a moment later and must not wipe what was typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Revoke the preview's object URL when it is replaced or the dialog closes.
  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  const chosenEvent = events.find((e) => e.id === eventId);
  // A banner may not run past the day its event ends.
  const latestEnd = chosenEvent?.endDate ? chosenEvent.endDate.slice(0, 10) : undefined;

  const positions = useMemo(() => {
    const cards = rates.data?.rates ?? [];
    return cards.map((rate) => {
      const availability = rates.data?.slots?.find((s) => s.slot === rate.slot) ?? null;
      return { rate, availability, perDay: audience === "city" ? rate.perDayCity : rate.perDayAllIndia };
    });
  }, [rates.data, audience]);
  const chosen = positions.find((p) => p.rate.slot === slot) ?? null;
  // A position that was free for other dates may be taken for these; clear it rather than submit a clash.
  useEffect(() => {
    if (chosen && chosen.availability && !chosen.availability.available) setSlot(null);
  }, [chosen]);

  async function pick(next: File | null) {
    setImageProblem("");
    setFile(null);
    setPreview(null);
    if (!next) return;
    const fileProblem = bannerFileProblem(next);
    if (fileProblem) return setImageProblem(fileProblem);
    try {
      const { width, height } = await readImageSize(next);
      const sizeProblem = bannerSizeProblem(width, height);
      if (sizeProblem) return setImageProblem(sizeProblem);
      setFile(next);
      setPreview(URL.createObjectURL(next));
    } catch (err) {
      setImageProblem(err instanceof Error ? err.message : "That file isn't a picture we can read.");
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (request.isPending) return;
    if (!eventId) return setError("Choose the event to promote.");
    if (audience === "city" && !city) return setError("Choose the city, or pick all of India.");
    if (!endsOn) return setError("Choose the last day the banner should run.");
    if (startsOn < earliest) return setError(`Choose a first day on or after ${formatShortDate(earliest)}, so there is time to review the picture and pay.`);
    if (endsOn < startsOn) return setError("The last day can't be before the first day.");
    if (!chosen) return setError("Choose a banner position.");
    if (!file) return setError(imageProblem || "Add the banner picture.");
    setError("");
    request.mutate(
      { eventId, startsOn, endsOn, slot: chosen.rate.slot, city: audienceCity, image: file, note, altText },
      {
        onSuccess: () => {
          toast.success("Request sent. You pay after we approve the picture.");
          onOpenChange(false);
        },
        onError: (err) => setError(err instanceof Error ? err.message : "Could not send the request."),
      },
    );
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !request.isPending && onOpenChange(next)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <form onSubmit={submit} className="space-y-5">
          <DialogHeader>
            <DialogTitle>Book a homepage banner</DialogTitle>
            <DialogDescription>
              Your picture goes in the large banner on the homepage, right under the search and opens your event. Pick where, for how long and which position. We check the picture first; you pay only once it is approved, and the position is held for you while you do.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            <Label htmlFor="promo-event">Event</Label>
            <Select value={eventId} onValueChange={setEventId} disabled={isLoading || events.length === 0}>
              <SelectTrigger id="promo-event">
                <SelectValue placeholder={isLoading ? "Loading events..." : events.length === 0 ? "No public events to promote yet" : "Choose an event"} />
              </SelectTrigger>
              <SelectContent>
                {events.map((e) => (
                  <SelectItem key={e.id} value={e.id}>
                    {e.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {!isLoading && events.length === 0 && <p className="text-xs text-muted-foreground">Publish an event and make it public first. Drafts and finished events can't be promoted.</p>}
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Who sees it</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {(
                [
                  { value: ALL_INDIA, title: "All of India", text: "Every visitor to the homepage." },
                  { value: "city", title: "One city", text: "Only visitors who picked that city. Costs less." },
                ] as const
              ).map((option) => (
                <label
                  key={option.value}
                  className={cn("flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm transition-colors", audience === option.value ? "border-primary bg-primary/5" : "border-border hover:bg-muted")}
                >
                  <input type="radio" name="promo-audience" className="mt-1" checked={audience === option.value} onChange={() => setAudience(option.value)} />
                  <span>
                    <span className="block font-medium">{option.title}</span>
                    <span className="block text-xs text-muted-foreground">{option.text}</span>
                  </span>
                </label>
              ))}
            </div>
            {audience === "city" && (
              <div className="pt-1">
                <Label htmlFor="promo-city" className="sr-only">
                  City
                </Label>
                <SearchableSelect id="promo-city" aria-label="City for the banner" value={city} onValueChange={setCity} options={CITY_OPTIONS} placeholder="Choose a city" searchPlaceholder="Search cities" emptyText="No city matches." />
              </div>
            )}
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="promo-start">First day</Label>
              <Input id="promo-start" type="date" min={earliest} max={latestEnd} value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
              <p className="text-xs text-muted-foreground">At least {minLead} days from today, to leave time to review and pay.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="promo-end">Last day</Label>
              <Input id="promo-end" type="date" min={startsOn || earliest} max={latestEnd} value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
              <p className="text-xs text-muted-foreground">Up to 60 days{latestEnd ? `, and no later than the event's last day (${formatShortDate(latestEnd)})` : ""}.</p>
            </div>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Position in the banner</legend>
            <p className="text-xs text-muted-foreground">Position 1 is the first picture visitors see. Prices are per day{audience === "city" ? " for one city" : " for all of India"}.</p>
            {rates.isLoading ? (
              <p className="text-sm text-muted-foreground" role="status">
                Loading prices...
              </p>
            ) : rates.isError ? (
              <p role="alert" className="text-sm text-destructive">
                Couldn't load the prices. Close this and try again.
              </p>
            ) : (
              <div role="radiogroup" aria-label="Banner position" className="grid gap-2 sm:grid-cols-2">
                {positions.map(({ rate, availability, perDay }) => {
                  const taken = availability ? !availability.available : false;
                  const selected = slot === rate.slot;
                  return (
                    <button
                      key={rate.slot}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={taken}
                      onClick={() => setSlot(rate.slot)}
                      className={cn(
                        "flex items-start justify-between gap-3 rounded-lg border p-3 text-left text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary",
                        selected ? "border-primary bg-primary/5" : "border-border hover:bg-muted",
                        taken && "cursor-not-allowed opacity-60 hover:bg-transparent",
                      )}
                    >
                      <span>
                        <span className="block font-medium">
                          {rate.slot}. {POSITION_NAME[rate.slot - 1] ?? `Position ${rate.slot}`}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {taken ? `Booked until ${formatShortDate(availability?.takenUntil)}` : availability ? `Free for ${availability.days} day${availability.days === 1 ? "" : "s"}` : "Choose dates to see if it is free"}
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block font-semibold">{formatCurrency(perDay)}/day</span>
                        {availability && !taken && <span className="block text-xs text-muted-foreground">{formatCurrency(availability.amount)} total</span>}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </fieldset>

          <div className="space-y-2">
            <Label htmlFor="promo-image">Banner picture</Label>
            <Input id="promo-image" type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => void pick(e.target.files?.[0] ?? null)} />
            <p className="text-xs text-muted-foreground">
              A wide picture, {BANNER_RECOMMENDED.width} x {BANNER_RECOMMENDED.height} px is ideal (8 : 3). JPG, PNG or WebP, under {BANNER_MAX_BYTES / (1024 * 1024)} MB. Use a photo without words on it: we write the event's name, date, place and price beside it, and the edges are cut to a curve.
            </p>
            {imageProblem && (
              <p role="alert" className="text-sm text-destructive">
                {imageProblem}
              </p>
            )}
            {preview && <img src={preview} alt="Preview of your banner" className="aspect-[16/6] w-full rounded-lg border border-border object-cover" />}
          </div>

          <div className="space-y-2">
            <Label htmlFor="promo-alt">Picture description (for screen readers)</Label>
            <Input id="promo-alt" maxLength={200} value={altText} onChange={(e) => setAltText(e.target.value)} placeholder={chosenEvent ? chosenEvent.title : "Defaults to the event name"} />
          </div>

          <div className="space-y-2">
            <Label htmlFor="promo-note">Note for the reviewer (optional)</Label>
            <Textarea id="promo-note" maxLength={500} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>

          <div className="rounded-lg bg-muted px-4 py-3 text-sm" aria-live="polite">
            {chosen?.availability ? (
              <>
                <p className="font-semibold">
                  {formatCurrency(chosen.availability.amount)} for {chosen.availability.days} day{chosen.availability.days === 1 ? "" : "s"}
                </p>
                <p className="text-xs text-muted-foreground">
                  {formatCurrency(chosen.perDay)} a day, position {chosen.rate.slot}, {audience === "city" && city ? city : "all of India"}. Nothing is charged now. If we approve the picture you have {rates.data?.paymentWindowHours ?? 48} hours to pay. If we don't, you pay nothing.
                </p>
              </>
            ) : (
              <p className="text-muted-foreground">Choose dates and a position to see the price.</p>
            )}
          </div>

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={request.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={request.isPending || events.length === 0}>
              <ImagePlus className="mr-1 h-4 w-4" />
              {request.isPending ? "Sending..." : "Send request"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function withdrawCopy(b: PromotionBanner | null): { title: string; text: string; action: string } {
  if (!b) return { title: "", text: "", action: "" };
  const paid = !!b.paidAt && b.amount > 0;
  const started = new Date(b.startsAt).getTime() <= Date.now();
  if (b.status === "PENDING" || b.status === "AWAITING_PAYMENT") {
    return { title: "Withdraw this request?", text: `The banner for ${b.event.title} will not be shown${b.status === "AWAITING_PAYMENT" ? " and its position is released" : ""}. Nothing has been charged. You can send a new request later.`, action: "Yes, withdraw" };
  }
  if (paid && !started) {
    return { title: "Cancel and get a refund?", text: `The banner for ${b.event.title} has not started, so the full ${formatCurrency(b.amount)} you paid is returned to your original payment method.`, action: "Cancel and refund" };
  }
  if (paid) {
    return { title: "Stop this banner?", text: `The banner for ${b.event.title} has already started, so it stops showing but the ${formatCurrency(b.amount)} fee is not returned.`, action: "Yes, stop it" };
  }
  return { title: "Stop this banner?", text: `The banner for ${b.event.title} will not be shown. You can send a new request later.`, action: "Yes, stop it" };
}

export default function Promotions() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const canRequest = hasOrganizerPermission(user?.roles, "event:update");
  const { data, isLoading, isError, refetch } = usePromotions();
  const banners = data?.banners ?? [];
  const withdraw = useWithdrawBanner();
  const pay = usePayBanner();
  const [requestOpen, setRequestOpen] = useState(false);
  const [withdrawTarget, setWithdrawTarget] = useState<PromotionBanner | null>(null);
  const [checkout, setCheckout] = useState<{ banner: PromotionBanner; data: BannerCheckout } | null>(null);
  const [payingId, setPayingId] = useState<string | null>(null);

  if (isLoading) return <LoadingState label="Loading your banner requests..." />;
  if (isError) return <ErrorState description="Couldn't load your banner requests." onRetry={() => refetch()} />;

  const copy = withdrawCopy(withdrawTarget);
  const grouped = groupBanners(banners);

  function startPayment(banner: PromotionBanner) {
    setPayingId(banner.id);
    pay.mutate(banner.id, {
      onSettled: () => setPayingId(null),
      onSuccess: (result) => setCheckout({ banner, data: result }),
      onError: (err) => {
        toast.error(err instanceof Error ? err.message : "Could not start the payment.");
        void refreshPromotions(queryClient);
      },
    });
  }

  return (
    <div className="space-y-6">
      <SectionTabs group="promote" />
      <PageHeader
        title="Feature your event"
        description="Book a spot in the large banner on the homepage, right under the search. You pay only after we approve your picture."
        actions={
          canRequest ? (
            <Button onClick={() => setRequestOpen(true)}>
              <Plus className="mr-2 h-4 w-4" />
              Book a banner
            </Button>
          ) : undefined
        }
      />

      {banners.length === 0 ? (
        <EmptyState
          icon={Megaphone}
          title="No banner bookings yet"
          description="Choose your event, the city (or all of India), the days and a position in the banner. We check the picture, then you pay and it goes live on your first day."
          action={canRequest ? <Button onClick={() => setRequestOpen(true)}>Book a banner</Button> : undefined}
        />
      ) : (
        <div className="space-y-8">
          {(["action", "current", "past"] as const).map((group) => {
            const list = grouped[group];
            if (list.length === 0) return null;
            return (
              <section key={group} aria-labelledby={`banners-${group}`} className="space-y-3">
                <h2 id={`banners-${group}`} className="font-semibold">
                  {GROUP_TITLE[group]} <span className="text-sm font-normal text-muted-foreground">({list.length})</span>
                </h2>
                <ul className="grid gap-4 lg:grid-cols-2">
              {list.map((b) => {
              const timing = confirmedBannerTiming(b);
              const status = timing === "live"
                ? { ...STATUS_COPY.APPROVED, label: "Live now", hint: "Showing on the homepage now, while your event is public." }
                : timing === "upcoming"
                  ? { ...STATUS_COPY.APPROVED, label: `Confirmed, starts ${formatShortDate(b.startsAt)}` }
                  : timing === "ended"
                    ? { ...STATUS_COPY.APPROVED, label: "Finished", variant: "outline" as const, hint: "This banner has run its dates." }
                    : STATUS_COPY[b.status];
              const canWithdraw = canRequest && timing !== "ended" && ["PENDING", "AWAITING_PAYMENT", "APPROVED", "PAUSED"].includes(b.status);
              return (
                <li key={b.id} className="overflow-hidden rounded-xl border border-border bg-card">
                  <img src={resolveAssetUrl(b.imageUrl)} alt={b.altText || b.event.title} className="aspect-[16/6] w-full bg-muted object-cover" loading="lazy" />
                  <div className="space-y-2 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold">{b.event.title}</p>
                      <Badge variant={status.variant}>{status.label}</Badge>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {formatShortDate(b.startsAt)} to {formatShortDate(b.endsAt)}
                      {b.slot !== null && ` · position ${b.slot} · ${b.targetCity ?? "all of India"}`}
                    </p>
                    {b.slot !== null && (
                      <p className="text-sm">
                        {b.complimentary ? (
                          <span className="font-medium">No fee (waived by us)</span>
                        ) : (
                          <>
                            <span className="font-semibold">{formatCurrency(b.amount)}</span>
                            <span className="text-muted-foreground">
                              {" "}
                              for {b.days} day{b.days === 1 ? "" : "s"}
                              {b.paidAt ? ` · paid ${formatShortDate(b.paidAt)}` : ""}
                            </span>
                          </>
                        )}
                      </p>
                    )}
                    {(timing === "live" || timing === "ended" || b.status === "PAUSED") && (
                    <p className="text-sm">
                      <span className="font-semibold">{(b.clickCount ?? 0).toLocaleString("en-IN")}</span>
                      <span className="text-muted-foreground"> click{b.clickCount === 1 ? "" : "s"} from the homepage</span>
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground">{status.hint}</p>
                    {b.status === "AWAITING_PAYMENT" && b.payBy && (
                      <p role="status" className="rounded-md bg-warning/10 px-3 py-2 text-sm text-warning-ink">
                        Pay by {formatDateTime(b.payBy)} to keep this position.
                      </p>
                    )}
                    {b.reviewNote && (
                      <p className="rounded-md bg-muted px-3 py-2 text-sm">
                        <span className="font-medium">From the reviewer: </span>
                        {b.reviewNote}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      {b.status === "AWAITING_PAYMENT" &&
                        (b.canPay ? (
                          <Button size="sm" onClick={() => startPayment(b)} disabled={pay.isPending}>
                            <CreditCard className="mr-1 h-4 w-4" />
                            {payingId === b.id ? "Opening..." : `Pay ${formatCurrency(b.amount)}`}
                          </Button>
                        ) : (
                          <p className="text-sm text-muted-foreground">Ask your organization's owner to pay for this banner.</p>
                        ))}
                      {canWithdraw && (
                        <Button variant="outline" size="sm" onClick={() => setWithdrawTarget(b)}>
                          <Undo2 className="mr-1 h-4 w-4" />
                          {b.status === "PENDING" || b.status === "AWAITING_PAYMENT" ? "Withdraw request" : "Stop this banner"}
                        </Button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
                </ul>
              </section>
            );
          })}
        </div>
      )}

      <FeaturedListingSection />

      <RequestDialog open={requestOpen} onOpenChange={setRequestOpen} />

      {checkout && (
        <PaymentGatewayDialog
          open
          payment={checkout.data.payment}
          order={checkout.data.order}
          onClose={() => {
            setCheckout(null);
            void refreshPromotions(queryClient);
          }}
          onSettled={(paymentStatus) => {
            if (paymentStatus === "paid") toast.success(`Paid. Your banner for ${checkout.banner.event.title} is confirmed.`);
            void refreshPromotions(queryClient);
          }}
        />
      )}

      <AlertDialog open={!!withdrawTarget} onOpenChange={(open) => !open && !withdraw.isPending && setWithdrawTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{copy.title}</AlertDialogTitle>
            <AlertDialogDescription>{copy.text}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={withdraw.isPending}>Keep it</AlertDialogCancel>
            <AlertDialogAction
              disabled={withdraw.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (!withdrawTarget) return;
                withdraw.mutate(withdrawTarget.id, {
                  onSuccess: (result) => {
                    toast.success(result?.message ?? "Banner withdrawn.");
                    setWithdrawTarget(null);
                  },
                  onError: (err) => {
                    toast.error(err instanceof Error ? err.message : "Could not withdraw the banner.");
                    setWithdrawTarget(null);
                  },
                });
              }}
            >
              {withdraw.isPending ? "Working..." : copy.action}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
