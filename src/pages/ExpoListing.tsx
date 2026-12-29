import { useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { CalendarDays, ExternalLink, MapPin, Tag, Users } from "lucide-react";
import { ApiError } from "@/lib/apiClient";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import SeoHead from "@/components/SeoHead";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useClaimExpo, useExpoListing, type ExpoListingPage } from "@/hooks/useExpoCalendar";
import { expoDates, expoDay } from "@/lib/expoCalendar";

const EMPTY = { name: "", email: "", phone: "", role: "", message: "", website: "" };

function ClaimDialog({ listing, open, onOpenChange }: { listing: ExpoListingPage; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [form, setForm] = useState(EMPTY);
  const claim = useClaimExpo(listing.slug);
  const set = (key: keyof typeof EMPTY) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!claim.isPending) onOpenChange(next); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        {claim.isSuccess ? (
          <>
            <DialogHeader>
              <DialogTitle>Thank you</DialogTitle>
              <DialogDescription>We will check that you run {listing.name} and contact you. The listing stays as it is until then.</DialogDescription>
            </DialogHeader>
            <DialogFooter><Button onClick={() => onOpenChange(false)}>Close</Button></DialogFooter>
          </>
        ) : (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); claim.mutate(form); }}>
            <DialogHeader>
              <DialogTitle>Is this your expo?</DialogTitle>
              <DialogDescription>Tell us who you are. Once we have checked, you can correct the details or sell tickets and stalls here.</DialogDescription>
            </DialogHeader>
            <div className="space-y-2"><Label htmlFor="claim-name">Your name</Label><Input id="claim-name" autoComplete="name" required minLength={2} maxLength={100} value={form.name} onChange={set("name")} /></div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2"><Label htmlFor="claim-email">Email</Label><Input id="claim-email" type="email" autoComplete="email" required maxLength={254} value={form.email} onChange={set("email")} /></div>
              <div className="space-y-2"><Label htmlFor="claim-phone">Phone</Label><Input id="claim-phone" type="tel" autoComplete="tel" required maxLength={20} value={form.phone} onChange={set("phone")} /></div>
            </div>
            <div className="space-y-2"><Label htmlFor="claim-role">What you do at the expo</Label><Input id="claim-role" required minLength={2} maxLength={100} placeholder="For example: director" value={form.role} onChange={set("role")} /></div>
            <div className="space-y-2"><Label htmlFor="claim-message">Anything to correct? (optional)</Label><Textarea id="claim-message" rows={3} maxLength={1000} value={form.message} onChange={set("message")} /></div>
            <div className="hidden" aria-hidden="true"><label htmlFor="claim-website">Website</label><input id="claim-website" tabIndex={-1} autoComplete="off" value={form.website} onChange={set("website")} /></div>
            {claim.isError && <p role="alert" className="text-sm text-destructive-ink">{claim.error instanceof Error ? claim.error.message : "Couldn't send this. Please try again."}</p>}
            <DialogFooter><Button type="submit" disabled={claim.isPending}>{claim.isPending ? "Sending…" : "Send"}</Button></DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** One expo that is not run on ExhibitTix: the facts, and the way to its own website. */
export default function ExpoListing() {
  const { slug } = useParams<{ slug: string }>();
  const { data, isLoading, isError, error, refetch } = useExpoListing(slug);
  const [claiming, setClaiming] = useState(false);
  if (data?.movedTo) return <Navigate to={data.movedTo} replace />;
  const listing = data?.listing;
  const missing = isError && error instanceof ApiError && error.status === 404;

  return (
    <div className="min-h-screen bg-background">
      <SeoHead
        title={listing ? `${listing.name}, ${listing.city}: ${expoDates(listing.startDate, listing.endDate)} | ExhibitTix` : "Expo calendar | ExhibitTix"}
        description={listing ? `${listing.name} is on ${expoDates(listing.startDate, listing.endDate)} at ${[listing.venue, listing.city].filter(Boolean).join(", ")}. ${listing.summary ?? ""}`.trim() : undefined}
        canonicalUrl={slug ? `/expo-calendar/${slug}` : "/expo-calendar"}
        robots={listing && !listing.ended ? undefined : "noindex,follow"}
      />
      <Header />
      <main className="container mx-auto max-w-3xl px-4 py-8 md:py-12">
        <Link to="/expo-calendar" className="inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline">All expos</Link>
        {isLoading ? (
          <div className="mt-4 space-y-4" aria-busy="true"><Skeleton className="h-10 w-2/3" /><Skeleton className="h-40 w-full" /></div>
        ) : missing ? (
          <EmptyState icon={CalendarDays} title="This expo is not in the calendar" action={<Button asChild><Link to="/expo-calendar">See all expos</Link></Button>} />
        ) : !listing ? (
          <ErrorState title="Couldn't load this expo" description="Please try again." onRetry={() => refetch()} />
        ) : (
          <article className="mt-2">
            <h1 className="font-display text-3xl font-semibold md:text-4xl">{listing.name}</h1>
            {listing.summary && <p className="mt-3 text-muted-foreground">{listing.summary}</p>}
            <dl className="mt-6 space-y-4 rounded-xl border border-border bg-card p-5">
              {[
                { icon: CalendarDays, label: "Dates", value: expoDates(listing.startDate, listing.endDate) },
                { icon: MapPin, label: "Place", value: [listing.venue, listing.city, listing.state].filter(Boolean).join(", ") },
                { icon: Users, label: "Organizer", value: listing.organizerName },
                { icon: Tag, label: "Industry", value: listing.category?.name },
              ].filter((row) => row.value).map(({ icon: Icon, label, value }) => (
                <div key={label} className="flex gap-3">
                  <Icon className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                  <div><dt className="text-sm text-muted-foreground">{label}</dt><dd className="font-medium">{value}</dd></div>
                </div>
              ))}
            </dl>
            {listing.ended && <p className="mt-6 font-medium">This expo has ended.</p>}
            <div className="mt-6 flex flex-col gap-3 sm:flex-row">
              <Button asChild size="lg"><a href={listing.officialUrl} target="_blank" rel="noopener noreferrer nofollow">Official website<ExternalLink className="ml-2 h-4 w-4" aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span></a></Button>
              {!listing.ended && <Button size="lg" variant="outline" onClick={() => setClaiming(true)}>This is my expo</Button>}
            </div>
            <p className="mt-6 text-sm text-muted-foreground">
              This expo is not run on ExhibitTix. We last checked these dates on {expoDay(listing.checkedAt)}
              {listing.sourceUrl !== listing.officialUrl && <> from <a href={listing.sourceUrl} target="_blank" rel="noopener noreferrer nofollow" className="font-medium text-primary hover:underline">this page<span className="sr-only"> (opens in a new tab)</span></a></>}. Check the official website before you travel.
            </p>
            <ClaimDialog listing={listing} open={claiming} onOpenChange={setClaiming} />
          </article>
        )}
      </main>
      <Footer />
    </div>
  );
}
