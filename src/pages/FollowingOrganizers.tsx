import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Building2, Heart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { AccountPageHeading, VisitorAccountLayout } from "@/components/account/VisitorAccountLayout";
import { FollowExhibitorButton } from "@/components/exhibitor/FollowExhibitorButton";
import { useFollowedExhibitors } from "@/hooks/useExhibitorDirectory";
import { resolveAssetUrl } from "@/lib/utils";
import { FollowButton } from "@/components/organizer/FollowButton";
import { api } from "@/lib/apiClient";
import { followerCountLabel } from "@/lib/socialProof";
import { formatPlace } from "@/lib/place";

interface FollowedOrganizer { id: string; name: string; slug: string | null; logoUrl: string | null; city: string | null; state: string | null; followerCount: number }

/** The organizers and exhibitors the visitor follows, each with its follower count and a Following button to undo it. */
export default function Following() {
  const query = useQuery({
    queryKey: ["organizers-following"],
    queryFn: async () => (await api.get<{ organizers: FollowedOrganizer[] }>("/api/organizers/following")).organizers,
    retry: 1,
  });
  const organizers = query.data ?? [];
  const exhibitorsQuery = useFollowedExhibitors();
  const exhibitors = exhibitorsQuery.data ?? [];
  const failed = query.isError || exhibitorsQuery.isError;
  return (
    <VisitorAccountLayout>
      <AccountPageHeading title="Following" description="We tell you about new events and new places. Others see how many follow, never your name." />
      {failed ? (
        <ErrorState title="Couldn't load who you follow" description="Please try again." onRetry={() => { void query.refetch(); void exhibitorsQuery.refetch(); }} />
      ) : query.isLoading || exhibitorsQuery.isLoading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-28 w-full rounded-xl" />)}</div>
      ) : organizers.length + exhibitors.length === 0 ? (
        <EmptyState icon={Heart} title="You're not following anyone yet" description="Follow an organizer to hear about their new events, or an exhibitor to hear where they will be." action={<div className="flex flex-wrap justify-center gap-3"><Button asChild variant="outline"><Link to="/find-organizers">Browse organizers</Link></Button><Button asChild variant="outline"><Link to="/exhibitor-directory">Browse exhibitors</Link></Button></div>} />
      ) : (
        <div className="space-y-8">
          {organizers.length > 0 && (
            <section aria-labelledby="following-organizers" className="space-y-3">
              <h2 id="following-organizers" className="font-display text-lg font-semibold">Organizers</h2>
              <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {organizers.map((organizer) => (
                  <li key={organizer.id}>
                    <Card className="flex h-full items-center gap-4 p-4">
                      {organizer.logoUrl ? (
                        <img src={organizer.logoUrl} alt="" className="h-14 w-14 shrink-0 rounded-xl object-cover" />
                      ) : (
                        <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-muted"><Building2 className="h-6 w-6" aria-hidden="true" /></div>
                      )}
                      <div className="min-w-0 flex-1">
                        {organizer.slug ? <Link to={`/organizers/${organizer.slug}`} className="line-clamp-2 break-words font-semibold hover:text-primary">{organizer.name}</Link> : <p className="line-clamp-2 break-words font-semibold">{organizer.name}</p>}
                        <p className="truncate text-sm text-muted-foreground">{formatPlace(null, organizer.city) || organizer.state}</p>
                        <p className="text-sm text-muted-foreground">{followerCountLabel(organizer.followerCount)}</p>
                      </div>
                      {organizer.slug && <div className="shrink-0"><FollowButton organizerId={organizer.id} slug={organizer.slug} returnTo="/following" /></div>}
                    </Card>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {exhibitors.length > 0 && (
            <section aria-labelledby="following-exhibitors" className="space-y-3">
              <h2 id="following-exhibitors" className="font-display text-lg font-semibold">Exhibitors</h2>
              <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {exhibitors.map((exhibitor) => (
                  <li key={exhibitor.id}>
                    <Card className="flex h-full items-center gap-4 p-4">
                      {exhibitor.logoUrl ? (
                        <img src={resolveAssetUrl(exhibitor.logoUrl)} alt="" className="h-14 w-14 shrink-0 rounded-xl border object-contain" />
                      ) : (
                        <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-muted"><Building2 className="h-6 w-6" aria-hidden="true" /></div>
                      )}
                      <div className="min-w-0 flex-1">
                        <Link to={`/exhibitor-directory/${exhibitor.id}`} className="line-clamp-2 break-words font-semibold hover:text-primary">{exhibitor.companyName}</Link>
                        <p className="truncate text-sm text-muted-foreground">{exhibitor.directoryCity || exhibitor.businessType}</p>
                        <p className="text-sm text-muted-foreground">{followerCountLabel(exhibitor.followerCount)}</p>
                      </div>
                      <div className="shrink-0"><FollowExhibitorButton id={exhibitor.id} name={exhibitor.companyName} returnTo="/following" /></div>
                    </Card>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </VisitorAccountLayout>
  );
}
