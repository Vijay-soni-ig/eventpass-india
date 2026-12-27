import { Link } from "react-router-dom";
import { Building2, Mail, Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FollowButton } from "@/components/organizer/FollowButton";
import { followerCountLabel } from "@/lib/socialProof";
import { telHref } from "@/hooks/useSiteContact";
import type { UniversalEventDetail } from "@/types/event";

/**
 * Who runs the event and how to reach them. Contact details and the follow button come from the organizer's
 * public profile, so they are left out when that profile is private (no slug). Their other events appear in
 * "You might also like" further down, not here.
 */
export function EventOrganizerCard({ organizer, returnTo }: {
  organizer: UniversalEventDetail["organizer"];
  returnTo: string;
}) {
  const isPublic = Boolean(organizer.slug);
  const place = [organizer.city, organizer.state].filter(Boolean).join(", ");
  const followers = organizer.followerCount ? followerCountLabel(organizer.followerCount) : null;
  return (
    <Card id="organizer" className="scroll-mt-44 short:scroll-mt-4">
      <CardHeader><CardTitle as="h2">Organizer</CardTitle></CardHeader>
      <CardContent>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            {organizer.logoUrl ? <img src={organizer.logoUrl} alt="" className="h-14 w-14 shrink-0 rounded-xl object-cover" /> : <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-muted"><Building2 className="h-6 w-6" aria-hidden="true" /></div>}
            <div className="min-w-0">
              <p className="break-words font-semibold">{organizer.name}</p>
              {(place || followers) && (
                <p className="text-sm text-muted-foreground">
                  {place}
                  {place && followers && " · "}
                  {followers && <span data-testid="organizer-follower-count">{followers}</span>}
                </p>
              )}
              {isPublic && organizer.publicPhone && (
                <a className="inline-flex min-h-11 items-center gap-2 text-sm text-primary hover:underline" href={telHref(organizer.publicPhone)}>
                  <Phone className="h-4 w-4" aria-hidden="true" />{organizer.publicPhone}
                </a>
              )}
              {isPublic && <Link className="flex min-h-11 items-center text-sm text-primary hover:underline" to={`/organizers/${organizer.slug}`}>View organizer</Link>}
            </div>
          </div>
          {isPublic && (
            <div className="flex flex-wrap gap-2">
              <FollowButton organizerId={organizer.id} slug={organizer.slug!} returnTo={returnTo} />
              {organizer.publicEmail && <Button asChild variant="outline" className="gap-2"><a href={`mailto:${organizer.publicEmail}`}><Mail className="h-4 w-4" aria-hidden="true" />Contact organizer</a></Button>}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
