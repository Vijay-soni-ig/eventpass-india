import { Copy, Check, Globe, Share2, Users, Building2, MessageCircle, PartyPopper } from "lucide-react";
import { siteOrigin } from "@/lib/nativeApp";
import { lazy, Suspense, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { toast } from "sonner";
import { shareMessage, whatsappShareUrl } from "@/lib/shareLinks";
import { SHARE_SOURCES, tagLink } from "@/lib/trafficSource";

const WebsiteEmbed = lazy(() => import("@/components/organizer/WebsiteEmbed"));

type Props = {
  /** May change the event: only then can it be put on the organizer's own website. */
  canEmbed?: boolean;
  eventId: string;
  exhibitionId?: string | null;
  /** A non-exhibition event that takes exhibitors: businesses apply from the exhibitor dashboard. */
  exhibitorsEnabled?: boolean;
  /** The event's name, used in the message a share sends. */
  title?: string;
  /** Controlled open state, e.g. to open the dialog right after publishing. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** The event has just gone live: the dialog celebrates that and asks the organizer to spread the word. */
  justPublished?: boolean;
};

type Audience = "visitor" | "exhibitor";

export default function ShareEventLinks({ eventId, exhibitionId, exhibitorsEnabled = false, title, open: openProp, onOpenChange, justPublished = false, canEmbed = false }: Props) {
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = (next: boolean) => {
    if (openProp === undefined) setOpenState(next);
    if (!next) setOnWebsite(false);
    onOpenChange?.(next);
  };
  const [onWebsite, setOnWebsite] = useState(false);
  const [copied, setCopied] = useState<Audience | null>(null);
  const origin = siteOrigin();
  // The organizer can tag the visitor link with where it is shared, so sales can be traced back to it.
  const [source, setSource] = useState<string>("");
  const visitorUrl = tagLink(`${origin}/event/${eventId}`, source || null);
  const exhibitorUrl = exhibitionId
    ? `${origin}/exhibition/${exhibitionId}/exhibit`
    : exhibitorsEnabled ? `${origin}/exhibitor-dashboard/discover/${eventId}` : null;

  const copy = async (kind: Audience, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(kind);
      toast.success(`${kind === "visitor" ? "Visitor" : "Exhibitor"} link copied`);
      window.setTimeout(() => setCopied(null), 1600);
    } catch {
      toast.error("Could not copy the link");
    }
  };

  const share = async (kind: Audience, url: string) => {
    if (navigator.share) {
      try {
        await navigator.share({ title: title ?? (kind === "visitor" ? "Visitor event link" : "Exhibitor event link"), text: shareMessage(kind, title), url });
      } catch {
        // The person closed the share sheet; nothing to do.
      }
      return;
    }
    await copy(kind, url);
  };

  const linkActions = (kind: Audience, url: string) => (
    <>
      <div className="rounded-md border bg-muted/30 p-2 text-xs break-all">{url}</div>
      <div className="flex gap-2">
        <Button size="sm" className="flex-1" onClick={() => copy(kind, url)}>
          {copied === kind ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}
          {copied === kind ? "Copied" : "Copy"}
        </Button>
        <Button asChild size="sm" variant="outline">
          <a href={whatsappShareUrl(kind, kind === "visitor" ? tagLink(`${origin}/event/${eventId}`, "whatsapp") : url, title)} target="_blank" rel="noopener noreferrer" aria-label={`Share ${kind} link on WhatsApp`}>
            <MessageCircle className="mr-1.5 h-4 w-4" aria-hidden="true" />WhatsApp
          </a>
        </Button>
        <Button size="sm" variant="outline" onClick={() => share(kind, url)} aria-label={`Share ${kind} link`}><Share2 className="h-4 w-4" /></Button>
      </div>
    </>
  );

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" className="gap-2"><Share2 className="h-4 w-4" />Share</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {justPublished && !onWebsite && <PartyPopper className="h-5 w-5 text-primary" aria-hidden="true" />}
            {onWebsite ? "Show it on your website" : justPublished ? "Your event is live" : "Share event"}
          </DialogTitle>
          <DialogDescription>
            {onWebsite
              ? `Visitors buy tickets${exhibitionId ? " and businesses choose a stall" : ""} from your own site.`
              : justPublished
              ? `Visitors can find and book it now. Share the ${exhibitionId ? "links so people hear about it: the visitor link for attendees, the exhibitor link for businesses booking a stall" : "link so people hear about it"}.`
              : exhibitionId ? "Use the visitor link for attendees and the exhibitor link for businesses applying for a stall." : "Send this link to the people you want to come."}
          </DialogDescription>
        </DialogHeader>
        {onWebsite ? (
          <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Loading...</p>}>
            <WebsiteEmbed eventId={eventId} title={title} hasStalls={Boolean(exhibitionId)} onBack={() => setOnWebsite(false)} />
          </Suspense>
        ) : <>
        <div className="grid gap-4 sm:grid-cols-2">
          <Card>
            <CardHeader className="pb-3"><CardTitle className="flex items-center gap-2 text-base"><Users className="h-4 w-4" />Visitors</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">Event details, registration and ticket purchase.</p>
              <div>
                <Label htmlFor="share-source" className="text-xs text-muted-foreground">Where will you share it? <span>(optional, shows up in your sales)</span></Label>
                <select id="share-source" className="mt-1 flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={source} onChange={(e) => setSource(e.target.value)}>
                  <option value="">Not tagged</option>
                  {SHARE_SOURCES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
              </div>
              {linkActions("visitor", visitorUrl)}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3"><CardTitle className="flex items-center gap-2 text-base"><Building2 className="h-4 w-4" />Exhibitors</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">{exhibitionId ? "Exhibitor information, application and stall booking." : "Businesses sign in as an exhibitor and apply to exhibit."}</p>
              {exhibitorUrl ? (
                linkActions("exhibitor", exhibitorUrl)
              ) : (
                <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">This event does not take exhibitors. Turn on Exhibitors in Event settings to get a link businesses can apply from.</p>
              )}
            </CardContent>
          </Card>
        </div>
        {canEmbed && (
          <Button type="button" variant="outline" className="justify-self-start" onClick={() => setOnWebsite(true)}><Globe className="h-4 w-4" aria-hidden="true" />Show it on your own website</Button>
        )}
        </>}
      </DialogContent>
    </Dialog>
  );
}
