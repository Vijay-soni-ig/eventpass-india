import { useState, type ReactNode } from "react";
import { siteOrigin } from "@/lib/nativeApp";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Check, CheckCircle2, Copy, Gift, MapPin, MessageCircle } from "lucide-react";
import { toast } from "sonner";
import Footer from "@/components/layout/Footer";
import Header from "@/components/layout/Header";
import SeoHead from "@/components/SeoHead";
import { StampRow } from "@/components/tickets/StampRow";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { useMyExpoPass, type MyExpoPass } from "@/hooks/useExpoPass";
import { ApiError } from "@/lib/apiClient";
import { formatEventDays } from "@/lib/eventDates";
import { inviteLink } from "@/lib/expoPassInvite";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** One line that says what to do now. */
function nextStep({ day, entered, progress, offers }: MyExpoPass): string {
  if (day === "OVER") return "This event is over. Thanks for coming!";
  if (day === "BEFORE") return "Your pass starts when the event opens. Scan the Expo Pass sign at each stall you visit.";
  if (!entered) return "Get your ticket scanned at the entrance first. Then scan the Expo Pass sign at each stall.";
  if (progress.unlocked) return offers.length > 0 ? "Offers unlocked! Go to the stall and show your ticket there." : "All stamps collected! There are no offers to use right now.";
  return `Scan the Expo Pass sign at ${plural(progress.needed - progress.total, "more stall")} with your phone camera to unlock the offers.`;
}

function InviteFriends({ pass }: { pass: MyExpoPass }) {
  const [copied, setCopied] = useState(false);
  const url = inviteLink(siteOrigin(), pass.event.id, pass.inviteCode);
  const message = `Come to ${pass.event.title} with me. Get your ticket with this link and we both get an extra Expo Pass stamp:`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch { toast.error("Could not copy the link. Use WhatsApp instead."); }
  };
  return (
    <section aria-labelledby="invite-title" className="space-y-3 rounded-xl border border-border bg-card p-5">
      <div className="space-y-1">
        <h2 id="invite-title" className="font-semibold">Bring a friend</h2>
        <p className="text-sm text-muted-foreground">A friend who gets a first ticket with your link and comes gives you both one stamp. This way you can get at most {plural(pass.maxInviteStamps, "stamp")}.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline"><a href={`https://wa.me/?text=${encodeURIComponent(`${message}\n${url}`)}`} target="_blank" rel="noopener noreferrer"><MessageCircle className="mr-2 h-4 w-4" aria-hidden="true" />WhatsApp</a></Button>
        <Button type="button" variant="outline" onClick={() => void copy()}>{copied ? <Check className="mr-2 h-4 w-4" aria-hidden="true" /> : <Copy className="mr-2 h-4 w-4" aria-hidden="true" />}{copied ? "Copied" : "Copy link"}</Button>
      </div>
    </section>
  );
}

/** A visitor's Expo Pass for one event: the stamps they have, and the offers those open. */
export default function ExpoPassPage() {
  const { eventId } = useParams();
  const { data: pass, isLoading, error, refetch } = useMyExpoPass(eventId);
  const page = (content: ReactNode) => (
    <div className="min-h-screen bg-background">
      <SeoHead title="Expo Pass | ExhibitTix" robots="noindex, nofollow" />
      <Header />
      <main className="container mx-auto max-w-xl px-4 py-8">{content}</main>
      <Footer />
    </div>
  );
  if (isLoading) return page(<Skeleton className="h-80 w-full" />);
  if (error instanceof ApiError && error.status === 404) return page(<EmptyState icon={Gift} title="No Expo Pass here" description="You need a ticket for an event that has an Expo Pass." action={<Button asChild><Link to="/my-tickets">My tickets</Link></Button>} />);
  if (!pass) return page(<ErrorState description="Couldn't load your Expo Pass." onRetry={() => refetch()} />);

  const { progress, day } = pass;
  const canUse = day === "TODAY" && pass.entered && progress.unlocked;
  return page(
    <div className="space-y-6">
      <div>
        <Link to={`/my-tickets/event/${pass.ticketId}`} className="mb-2 inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" aria-hidden="true" />My ticket</Link>
        <h1 className="font-display text-2xl font-semibold">Expo Pass</h1>
        <p className="font-medium">{pass.event.title}</p>
        <p className="text-sm text-muted-foreground">{formatEventDays(pass.event.startDate, pass.event.endDate)}</p>
      </div>

      <section aria-labelledby="stamps-title" className="space-y-4 rounded-xl border border-border bg-card p-5">
        <h2 id="stamps-title" className="font-semibold">{Math.min(progress.total, progress.needed)} of {progress.needed} stamps</h2>
        <StampRow stalls={progress.stalls} invites={progress.invites} needed={progress.needed} />
        <p className="text-sm text-muted-foreground">{nextStep(pass)}</p>
        {canUse && pass.offers.some((offer) => !offer.used) && <Button asChild className="w-full sm:w-auto"><Link to={`/my-tickets/event/${pass.ticketId}`}>Show my ticket</Link></Button>}
        {pass.stamps.length > 0 && (
          <details className="border-t border-border pt-3 text-sm">
            <summary className="cursor-pointer font-medium">Stalls you visited ({pass.stamps.length})</summary>
            <ul className="mt-2 space-y-1 text-muted-foreground">{pass.stamps.map((stamp) => <li key={stamp.exhibitorBusinessId} className="break-words">{stamp.companyName ?? "Exhibitor"}</li>)}</ul>
          </details>
        )}
      </section>

      {pass.offers.length > 0 && (
        <section aria-labelledby="offers-title" className="space-y-3">
          <h2 id="offers-title" className="font-semibold">Offers <span className="font-normal text-muted-foreground">({canUse ? "each one once" : `unlock with ${progress.needed} stamps`})</span></h2>
          <ul className="divide-y divide-border rounded-xl border border-border bg-card">
            {pass.offers.map((offer) => (
              <li key={offer.id} className="flex items-start gap-3 p-4">
                <Gift className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="break-words font-medium">{offer.title}</p>
                  {offer.details && <p className="break-words text-sm text-muted-foreground">{offer.details}</p>}
                  <p className="flex items-start gap-1 text-sm text-muted-foreground"><MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /><span className="break-words">{[offer.companyName, offer.stallCodes.length > 0 ? `stall ${offer.stallCodes.join(", ")}` : null].filter(Boolean).join(", ")}{!offer.used && offer.left !== null && offer.left <= 20 ? ` · ${offer.left} left` : ""}</span></p>
                </div>
                {offer.used && <p className="flex shrink-0 items-center gap-1 text-sm font-medium text-success-ink"><CheckCircle2 className="h-4 w-4" aria-hidden="true" />Used</p>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {day !== "OVER" && <InviteFriends pass={pass} />}
    </div>,
  );
}
