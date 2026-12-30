import { Link } from "react-router-dom";
import { Building2, Mail, Phone } from "lucide-react";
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
        <div className="space-y-3">
          <div className="flex items-center gap-3">
            {organizer.logoUrl ? <img src={organizer.logoUrl} alt="" className="h-12 w-12 shrink-0 rounded-xl object-cover" /> : <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-muted"><Building2 className="h-5 w-5" aria-hidden="true" /></div>}
            <div className="min-w-0 flex-1">
              <p className="break-words font-semibold">{isPublic ? <Link className="hover:text-primary hover:underline" to={`/organizers/${organizer.slug}`}>{organizer.name}</Link> : organizer.name}</p>
              {(place || followers) && (
                <p className="text-sm text-muted-foreground">
                  {place}
                  {place && followers && " · "}
                  {followers && <span data-testid="organizer-follower-count">{followers}</span>}
                </p>
              )}
            </div>
            {isPublic && <div className="shrink-0"><FollowButton organizerId={organizer.id} slug={organizer.slug!} returnTo={returnTo} quiet /></div>}
          </div>
          {isPublic && (organizer.publicPhone || organizer.publicEmail) && (
            <div className="flex flex-wrap gap-x-5">
              {organizer.publicPhone && <a className="inline-flex min-h-11 items-center gap-2 text-sm text-primary hover:underline" href={telHref(organizer.publicPhone)}><Phone className="h-4 w-4" aria-hidden="true" />{organizer.publicPhone}</a>}
              {organizer.publicEmail && <a className="inline-flex min-h-11 items-center gap-2 text-sm text-primary hover:underline" href={`mailto:${organizer.publicEmail}`}><Mail className="h-4 w-4" aria-hidden="true" />Contact organizer</a>}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
