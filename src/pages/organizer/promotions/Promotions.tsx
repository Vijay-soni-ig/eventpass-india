import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ImagePlus, Megaphone, Plus, Undo2 } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import { usePromotableEvents, usePromotions, useRequestBanner, useWithdrawBanner, type BannerStatus, type PromotionBanner } from "@/hooks/organizer/usePromotions";
import { BANNER_MAX_BYTES, BANNER_RECOMMENDED, bannerFileProblem, bannerSizeProblem, readImageSize } from "@/lib/bannerImage";
import { formatShortDate } from "@/lib/dateFormat";
import { resolveAssetUrl } from "@/lib/utils";

const STATUS_COPY: Record<BannerStatus, { label: string; variant: "secondary" | "success" | "destructive" | "outline"; hint: string }> = {
  PENDING: { label: "Waiting for review", variant: "secondary", hint: "We review requests within a couple of working days." },
  APPROVED: { label: "Approved", variant: "success", hint: "Shows on the homepage during its dates, while your event is public." },
  REJECTED: { label: "Not approved", variant: "destructive", hint: "See the note below, then send a new request." },
  PAUSED: { label: "Paused", variant: "outline", hint: "Temporarily off the homepage." },
  WITHDRAWN: { label: "Withdrawn", variant: "outline", hint: "You withdrew this request." },
};

const today = () => new Date().toISOString().slice(0, 10);

function RequestDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { data: events = [], isLoading } = usePromotableEvents(open);
  const request = useRequestBanner();
  const [eventId, setEventId] = useState("");
  const [startsOn, setStartsOn] = useState(today());
  const [endsOn, setEndsOn] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [imageProblem, setImageProblem] = useState("");
  const [altText, setAltText] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setEventId("");
    setStartsOn(today());
    setEndsOn("");
    setFile(null);
    setPreview(null);
    setImageProblem("");
    setAltText("");
    setNote("");
    setError("");
  }, [open]);

  // Revoke the preview's object URL when it is replaced or the dialog closes.
  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  const chosenEvent = events.find((e) => e.id === eventId);
  // A banner may not run past the day its event ends.
  const latestEnd = chosenEvent?.endDate ? chosenEvent.endDate.slice(0, 10) : undefined;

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
    if (!file) return setError(imageProblem || "Add the banner picture.");
    if (!endsOn) return setError("Choose the last day the banner should run.");
    if (endsOn < startsOn) return setError("The last day can't be before the first day.");
    setError("");
    request.mutate(
      { eventId, startsOn, endsOn, image: file, note, altText },
      {
        onSuccess: () => {
          toast.success("Request sent. We'll review it and it will show here.");
          onOpenChange(false);
        },
        onError: (err) => setError(err instanceof Error ? err.message : "Could not send the request."),
      }
    );
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !request.isPending && onOpenChange(next)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Request a homepage banner</DialogTitle>
            <DialogDescription>
              Your picture goes in the banner at the top of the homepage and opens your event. It is shown only after we approve it, only on the dates you pick, and only while the event is public.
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

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="promo-start">First day</Label>
              <Input id="promo-start" type="date" min={today()} max={latestEnd} value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="promo-end">Last day</Label>
              <Input id="promo-end" type="date" min={startsOn || today()} max={latestEnd} value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
              <p className="text-xs text-muted-foreground">Up to 60 days{latestEnd ? `, and no later than the event's last day (${formatShortDate(latestEnd)})` : ""}.</p>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="promo-image">Banner picture</Label>
            <Input id="promo-image" type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => void pick(e.target.files?.[0] ?? null)} />
            <p className="text-xs text-muted-foreground">
              A wide picture, {BANNER_RECOMMENDED.width} x {BANNER_RECOMMENDED.height} px is ideal (8 : 3). JPG, PNG or WebP, under {BANNER_MAX_BYTES / (1024 * 1024)} MB. Keep the important part in the middle: phones show it taller and crop the sides.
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

export default function Promotions() {
  const { user } = useAuth();
  const canRequest = hasOrganizerPermission(user?.roles, "event:update");
  const { data: banners = [], isLoading, isError, refetch } = usePromotions();
  const withdraw = useWithdrawBanner();
  const [requestOpen, setRequestOpen] = useState(false);
  const [withdrawTarget, setWithdrawTarget] = useState<PromotionBanner | null>(null);

  if (isLoading) return <LoadingState label="Loading your banner requests..." />;
  if (isError) return <ErrorState description="Couldn't load your banner requests." onRetry={() => refetch()} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Feature your event"
        description="Get your event into the banner at the top of the homepage."
        actions={
          canRequest ? (
            <Button onClick={() => setRequestOpen(true)}>
              <Plus className="mr-2 h-4 w-4" />
              Request a banner
            </Button>
          ) : undefined
        }
      />

      {banners.length === 0 ? (
        <EmptyState
          icon={Megaphone}
          title="No banner requests yet"
          description="Send a picture and the dates you want, and we'll review it. Approved banners rotate with others at the top of the homepage and open your event page."
          action={canRequest ? <Button onClick={() => setRequestOpen(true)}>Request a banner</Button> : undefined}
        />
      ) : (
        <ul className="grid gap-4 lg:grid-cols-2">
          {banners.map((b) => {
            const status = STATUS_COPY[b.status];
            const canWithdraw = canRequest && (b.status === "PENDING" || b.status === "APPROVED" || b.status === "PAUSED");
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
                  </p>
                  <p className="text-xs text-muted-foreground">{status.hint}</p>
                  {b.reviewNote && (
                    <p className="rounded-md bg-muted px-3 py-2 text-sm">
                      <span className="font-medium">From the reviewer: </span>
                      {b.reviewNote}
                    </p>
                  )}
                  {canWithdraw && (
                    <Button variant="outline" size="sm" onClick={() => setWithdrawTarget(b)}>
                      <Undo2 className="mr-1 h-4 w-4" />
                      {b.status === "PENDING" ? "Withdraw request" : "Stop this banner"}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <RequestDialog open={requestOpen} onOpenChange={setRequestOpen} />

      <AlertDialog open={!!withdrawTarget} onOpenChange={(open) => !open && !withdraw.isPending && setWithdrawTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{withdrawTarget?.status === "PENDING" ? "Withdraw this request?" : "Stop this banner?"}</AlertDialogTitle>
            <AlertDialogDescription>
              The banner for {withdrawTarget?.event.title} will not be shown. You can send a new request later.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={withdraw.isPending}>Keep it</AlertDialogCancel>
            <AlertDialogAction
              disabled={withdraw.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (!withdrawTarget) return;
                withdraw.mutate(withdrawTarget.id, {
                  onSuccess: () => {
                    toast.success("Banner withdrawn.");
                    setWithdrawTarget(null);
                  },
                  onError: (err) => {
                    toast.error(err instanceof Error ? err.message : "Could not withdraw the banner.");
                    setWithdrawTarget(null);
                  },
                });
              }}
            >
              {withdraw.isPending ? "Working..." : "Yes, withdraw"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
