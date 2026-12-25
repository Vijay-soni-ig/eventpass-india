import { Link } from "react-router-dom";
import { BadgeCheck, Building2, Mail, Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FollowButton } from "@/components/organizer/FollowButton";
import { usePublicOrganizerEvents } from "@/hooks/usePublicOrganizer";
import { followerCountLabel } from "@/lib/socialProof";
import { telHref } from "@/hooks/useSiteContact";
import { getPublicEventPath } from "@/lib/publicUrls";
import type { UniversalEventDetail } from "@/types/event";

const MORE_SHOWN = 3;

function shortDates(start: string | null, end: string | null) {
  if (!start) return "Date to be announced";
  const format = (value: string) => new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  if (!end || new Date(start).toDateString() === new Date(end).toDateString()) return format(start);
  return `${format(start)} – ${format(end)}`;
}

/**
 * Who runs the event, how to reach them, and what else they have coming up. The organizer's other upcoming
 * events come from their public profile, so the list is left out when that profile is private.
 */
export function EventOrganizerCard({ eventId, organizer, returnTo }: {
  eventId: string;
  organizer: UniversalEventDetail["organizer"];
  returnTo: string;
}) {
  const { data } = usePublicOrganizerEvents(organizer.slug ?? undefined, "upcoming");
  const more = (data?.exhibitions ?? []).filter((item) => (item.eventId ?? item.id) !== eventId).slice(0, MORE_SHOWN);
  const place = [organizer.city, organizer.state].filter(Boolean).join(", ");
  const followers = organizer.followerCount ? followerCountLabel(organizer.followerCount) : null;
  return (
    <Card id="organizer" className="scroll-mt-44">
      <CardHeader><CardTitle as="h2">Organizer</CardTitle></CardHeader>
      <CardContent className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            {organizer.logoUrl ? <img src={organizer.logoUrl} alt="" className="h-14 w-14 shrink-0 rounded-xl object-cover" /> : <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-muted"><Building2 className="h-6 w-6" aria-hidden="true" /></div>}
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold">
                {organizer.name}
                {organizer.verified && <span className="inline-flex items-center gap-1 text-sm font-medium text-success-ink"><BadgeCheck className="h-4 w-4" aria-hidden="true" />Verified</span>}
              </p>
              {(place || followers) && (
                <p className="text-sm text-muted-foreground">
                  {place}
                  {place && followers && " · "}
                  {followers && <span data-testid="organizer-follower-count">{followers}</span>}
                </p>
              )}
              {organizer.slug && <Link className="inline-flex min-h-11 items-center text-sm text-primary hover:underline" to={`/organizers/${organizer.slug}`}>View organizer</Link>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {organizer.slug && <FollowButton organizerId={organizer.id} slug={organizer.slug} returnTo={returnTo} />}
            {organizer.publicEmail && <Button asChild variant="outline" className="gap-2"><a href={`mailto:${organizer.publicEmail}`}><Mail className="h-4 w-4" aria-hidden="true" />Contact organizer</a></Button>}
            {organizer.publicPhone && <Button asChild variant="outline" className="gap-2"><a href={telHref(organizer.publicPhone)}><Phone className="h-4 w-4" aria-hidden="true" />{organizer.publicPhone}</a></Button>}
          </div>
        </div>
        {more.length > 0 && (
          <div>
            <h3 className="mb-3 text-sm font-semibold">More from this organizer</h3>
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {more.map((item) => (
                <li key={item.eventId ?? item.id}>
                  <Link to={getPublicEventPath(item.eventId ?? item.id)} className="block h-full rounded-xl border p-4 transition-colors hover:bg-muted/50">
                    <p className="text-sm text-muted-foreground">{shortDates(item.startDate, item.endDate)}</p>
                    <p className="mt-1 font-semibold">{item.name}</p>
                    {item.city && <p className="mt-1 text-sm text-muted-foreground">{item.city}</p>}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
