import { useState } from "react";
import { toast } from "sonner";
import { Check, Pause, X } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { usePlatformBanners, useReviewBanner, type BannerFilter, type PlatformBanner } from "@/hooks/platform/useHomepageBanners";
import { formatShortDate } from "@/lib/dateFormat";
import { resolveAssetUrl } from "@/lib/utils";

const FILTERS: Array<{ value: BannerFilter; label: string }> = [
  { value: "PENDING", label: "Waiting" },
  { value: "APPROVED", label: "Approved" },
  { value: "PAUSED", label: "Paused" },
  { value: "REJECTED", label: "Not approved" },
  { value: "WITHDRAWN", label: "Withdrawn" },
  { value: "ALL", label: "All" },
];

const isoDay = (value: string) => value.slice(0, 10);

function BannerCard({ banner }: { banner: PlatformBanner }) {
  const review = useReviewBanner();
  const [startsOn, setStartsOn] = useState(isoDay(banner.startsAt));
  const [endsOn, setEndsOn] = useState(isoDay(banner.endsAt));
  const [order, setOrder] = useState(String(banner.sortOrder));
  const [note, setNote] = useState(banner.reviewNote ?? "");
  const eventPublic = banner.event.status === "PUBLISHED" && banner.event.visibility === "public" && !banner.event.archivedAt;
  const locked = banner.status === "WITHDRAWN";

  function act(status: "APPROVED" | "REJECTED" | "PAUSED") {
    const sortOrder = Number(order);
    review.mutate(
      {
        id: banner.id,
        status,
        reviewNote: note.trim() || null,
        startsOn,
        endsOn,
        sortOrder: Number.isInteger(sortOrder) && sortOrder >= 0 ? sortOrder : 0,
      },
      {
        onSuccess: () => toast.success(status === "APPROVED" ? "Banner approved." : status === "PAUSED" ? "Banner paused." : "Banner not approved."),
        onError: (err) => toast.error(err instanceof Error ? err.message : "Could not update the banner."),
      }
    );
  }

  return (
    <li className="overflow-hidden rounded-xl border border-border bg-card">
      <img src={resolveAssetUrl(banner.imageUrl)} alt={banner.altText || banner.event.title} className="aspect-[16/6] w-full bg-muted object-cover" loading="lazy" />
      <div className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate font-semibold">{banner.event.title}</p>
            <p className="truncate text-sm text-muted-foreground">{banner.organizer.name}</p>
          </div>
          <Badge variant={banner.status === "APPROVED" ? "success" : banner.status === "REJECTED" ? "destructive" : "secondary"}>{banner.status.toLowerCase()}</Badge>
        </div>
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

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor={`start-${banner.id}`} className="text-xs">First day</Label>
            <Input id={`start-${banner.id}`} type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} disabled={locked} />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`end-${banner.id}`} className="text-xs">Last day</Label>
            <Input id={`end-${banner.id}`} type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} disabled={locked} />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`order-${banner.id}`} className="text-xs">Position (0 = first)</Label>
            <Input id={`order-${banner.id}`} type="number" min={0} max={1000} value={order} onChange={(e) => setOrder(e.target.value)} disabled={locked} />
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`note-${banner.id}`} className="text-xs">Note to the organizer (they see this)</Label>
          <Input id={`note-${banner.id}`} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} disabled={locked} placeholder="e.g. Please resend with a sharper picture" />
        </div>

        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => act("APPROVED")} disabled={review.isPending || locked || !eventPublic}>
            <Check className="mr-1 h-4 w-4" />
            {banner.status === "APPROVED" ? "Save changes" : "Approve"}
          </Button>
          {banner.status === "APPROVED" && (
            <Button size="sm" variant="outline" onClick={() => act("PAUSED")} disabled={review.isPending}>
              <Pause className="mr-1 h-4 w-4" />
              Pause
            </Button>
          )}
          {banner.status !== "REJECTED" && !locked && (
            <Button size="sm" variant="outline" onClick={() => act("REJECTED")} disabled={review.isPending}>
              <X className="mr-1 h-4 w-4" />
              Don't approve
            </Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          Requested {formatShortDate(banner.createdAt)}
          {banner.reviewedAt ? ` · reviewed ${formatShortDate(banner.reviewedAt)}` : ""}
        </p>
      </div>
    </li>
  );
}

export default function HomepageBanners() {
  const [filter, setFilter] = useState<BannerFilter>("PENDING");
  const { data, isLoading, isError, refetch } = usePlatformBanners(filter);

  return (
    <div className="space-y-6">
      <PageHeader title="Homepage banners" description="Review the pictures organizers want at the top of the homepage." />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={filter} onValueChange={(v) => setFilter(v as BannerFilter)}>
          <TabsList className="h-auto flex-wrap justify-start">
            {FILTERS.map((f) => (
              <TabsTrigger key={f.value} value={f.value}>
                {f.label}
                {f.value === "PENDING" && data ? ` (${data.pending})` : ""}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        {data && (
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {data.live} of {data.maxLive} banner spots live right now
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
