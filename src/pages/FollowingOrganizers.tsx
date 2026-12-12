import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Building2, Heart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { AccountPageHeading, VisitorAccountLayout } from "@/components/account/VisitorAccountLayout";
import { FollowButton } from "@/components/organizer/FollowButton";
import { api } from "@/lib/apiClient";
import { followerCountLabel } from "@/lib/socialProof";
import { formatPlace } from "@/lib/place";

interface FollowedOrganizer { id: string; name: string; slug: string | null; logoUrl: string | null; city: string | null; state: string | null; followerCount: number }

/** The organizers the visitor follows, each with its follower count and a Following button to undo it. */
export default function FollowingOrganizers() {
  const query = useQuery({
    queryKey: ["organizers-following"],
    queryFn: async () => (await api.get<{ organizers: FollowedOrganizer[] }>("/api/organizers/following")).organizers,
    retry: 1,
  });
  const organizers = query.data ?? [];
  return (
    <VisitorAccountLayout>
      <AccountPageHeading title="Following" description="Organizers you follow. Their count of followers is public; your name is not." />
      {query.isError ? (
        <ErrorState title="Couldn't load who you follow" description="Please try again." onRetry={() => query.refetch()} />
      ) : query.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-28 w-full rounded-xl" />)}</div>
      ) : organizers.length === 0 ? (
        <EmptyState icon={Heart} title="You're not following anyone yet" description="Follow an organizer from an event page or their profile to keep up with what they run." action={<Button asChild><Link to="/organizers">Browse organizers</Link></Button>} />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {organizers.map((organizer) => (
            <li key={organizer.id}>
              <Card className="flex h-full items-center gap-4 p-4">
                {organizer.logoUrl ? (
                  <img src={organizer.logoUrl} alt="" className="h-14 w-14 shrink-0 rounded-xl object-cover" />
                ) : (
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-muted"><Building2 className="h-6 w-6" aria-hidden="true" /></div>
                )}
                <div className="min-w-0 flex-1">
                  {organizer.slug ? <Link to={`/organizers/${organizer.slug}`} className="block truncate font-semibold hover:text-primary">{organizer.name}</Link> : <p className="truncate font-semibold">{organizer.name}</p>}
                  <p className="truncate text-sm text-muted-foreground">{formatPlace(null, organizer.city) || organizer.state}</p>
                  <p className="text-sm text-muted-foreground">{followerCountLabel(organizer.followerCount)}</p>
                </div>
                {organizer.slug && <div className="shrink-0"><FollowButton organizerId={organizer.id} slug={organizer.slug} returnTo="/following" /></div>}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </VisitorAccountLayout>
  );
}
