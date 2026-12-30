import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import { Link } from "react-router-dom";
import { eventTypeLabel } from "@/lib/eventLabels";
import { PageHeader } from "@/components/ui/page-header";
import { Calendar, ArrowRight, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import { useEvents } from "@/hooks/useEvents";
import { AskEventLink } from "@/components/organizer/AskEventLink";
import { PlanUsageCard } from "@/components/organizer/PlanUsageCard";
import { SalesOverview } from "@/components/organizer/dashboard/SalesOverview";
import { ConfigurableDashboard } from "@/components/dashboard/ConfigurableDashboard";
import { NeedsAttention } from "@/components/organizer/dashboard/NeedsAttention";
import { FirstEventGuide } from "@/components/organizer/dashboard/FirstEventGuide";
import { useSavedVenues } from "@/components/venue/VenuePicker";
import { getFirstEventGuide } from "@/lib/firstEventGuide";

export default function OrganizerDashboard() {
  const { user } = useAuth();
  const canCreate = hasOrganizerPermission(user?.roles, "event:create");

  // 001E-6: organizer dashboard event list reads from canonical Event data.
  // Exhibition-specific analytics remain on the Exhibition domain until their
  // downstream migrations are complete.
  const { data: eventList, isLoading: eventsLoading, isError: eventsError, refetch: refetchEvents } = useEvents({
    status: "PUBLISHED",
    archived: false,
    sort: "startDate_asc",
    page: 1,
    limit: 5,
  });

  // Any event at all, draft included, decides where the first-event guide points.
  const anyEvent = useEvents({ archived: false, page: 1, limit: 1 });
  const savedVenues = useSavedVenues();
  // Same request as the Settings payment cards. Only people who can manage payments see the step.
  const paymentAccount = useQuery({
    queryKey: ["organizer-payment-account"],
    queryFn: () => api.get<{ organizers: Array<{ canManage: boolean; account: { status: string } | null; direct: { enabled: boolean } | null }> }>("/api/organizer/payment-account").then((r) => r.organizers),
    retry: false,
    enabled: hasOrganizerPermission(user?.roles, "payment:manage"),
  });

  if (eventsLoading || anyEvent.isLoading) return <LoadingState label="Loading your dashboard..." centered />;
  if (eventsError) {
    return <ErrorState centered description="Couldn't load your dashboard." onRetry={() => refetchEvents()} />;
  }

  const visibleEvents = eventList?.events ?? [];
  // Until something is published there is nothing to attend to or chart, so a new organizer
  // gets the steps to their first live event instead.
  const showGuide = canCreate && (eventList?.total ?? visibleEvents.length) === 0;
  const guideSteps = showGuide
    ? getFirstEventGuide({
        firstEvent: anyEvent.data?.events[0] ?? null,
        hasPublished: false,
        hasVenue: (savedVenues.data?.length ?? 0) > 0,
        hasPaymentRoute: paymentAccount.data?.length
          ? paymentAccount.data.some((row) => row.account?.status === "connected" || row.direct?.enabled)
          : undefined,
      })
    : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Organizer dashboard" description={`Welcome back${user?.fullName ? `, ${user.fullName.split(" ")[0]}` : ""}. Here is how your events are doing.`}
        actions={
          <>
            {!showGuide && <AskEventLink />}
            {/* The guide has its own button for the first event. */}
            {canCreate && !showGuide && (
          <Button asChild>
            <Link to="/organizer/events/new">
              <Plus className="w-4 h-4 mr-2" />
              Create event
            </Link>
          </Button>
        )}
          </>
        }
      />

      {showGuide ? <FirstEventGuide steps={guideSteps} /> : <NeedsAttention />}

      {/* A brand-new organizer sees only the guide; once a draft exists the numbers and charts come back below it. */}
      {(!showGuide || (anyEvent.data?.events.length ?? 0) > 0) && <ConfigurableDashboard />}
      {!showGuide && <SalesOverview />}

      <div className="grid items-start gap-4 lg:grid-cols-3">
        {!showGuide && (
          <section aria-labelledby="active-events-heading" className="rounded-xl border border-border bg-card p-4 sm:p-5 lg:col-span-2">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 id="active-events-heading" className="text-sm font-semibold">Coming up</h2>
              <Button asChild variant="ghost" size="sm" className="h-11 text-xs text-primary md:h-8">
                <Link to="/organizer/events">View all <ArrowRight className="ml-1 h-3 w-3" /></Link>
              </Button>
            </div>

            {visibleEvents.length > 0 ? (
              <ul className="divide-y divide-border">
                {visibleEvents.map((event) => {
                  const start = event.startDate ? new Date(event.startDate) : null;
                  return (
                    <li key={event.id}>
                      <Link
                        to={`/organizer/events/${event.id}`}
                        className="flex items-center gap-3 rounded-md py-3 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <div className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-lg bg-primary/10 text-primary" aria-hidden="true">
                          {start ? (
                            <>
                              <span className="text-xs font-medium uppercase leading-none">{start.toLocaleDateString("en-IN", { month: "short" })}</span>
                              <span className="text-base font-semibold leading-tight">{start.getDate()}</span>
                            </>
                          ) : <Calendar className="h-4 w-4" />}
                        </div>
                        <div className="min-w-0 flex-1">
                          <h3 className="truncate text-sm font-medium">{event.title}</h3>
                          <p className="truncate text-xs text-muted-foreground">{[event.city, eventTypeLabel(event.eventType)].filter(Boolean).join(" · ")}</p>
                        </div>
                        <StatusBadge status={event.status.toLowerCase()} />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyState
                icon={Calendar}
                title="No published events"
                description="Create and publish an event to see it here."
                action={canCreate ? <Button asChild size="sm"><Link to="/organizer/events/new">Create event</Link></Button> : undefined}
              />
            )}
          </section>
        )}
        <div className={showGuide ? "lg:col-span-3" : ""}>
          <PlanUsageCard />
        </div>
      </div>
    </div>
  );
}
