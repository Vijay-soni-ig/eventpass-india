import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import { Link } from "react-router-dom";
import { eventTypeLabel } from "@/lib/eventLabels";
import { PageHeader } from "@/components/ui/page-header";
import { Calendar, Ticket, ArrowRight, Plus, Building2, QrCode, CreditCard, BarChart3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import { useEvents } from "@/hooks/useEvents";
import { PlanUsageCard } from "@/components/organizer/PlanUsageCard";
import { ConfigurableDashboard } from "@/components/dashboard/ConfigurableDashboard";
import { NeedsAttention } from "@/components/organizer/dashboard/NeedsAttention";
import { FirstEventGuide } from "@/components/organizer/dashboard/FirstEventGuide";
import { useSavedVenues } from "@/components/venue/VenuePicker";
import { getFirstEventGuide } from "@/lib/firstEventGuide";

const QUICK_ACTIONS = [
  { label: "Create event", description: "Set up a new event", href: "/organizer/events/new", icon: Plus, permission: "event:create" as const },
  { label: "Manage exhibitors", description: "Applications and companies", href: "/organizer/exhibitors", icon: Building2, permission: "exhibitionExhibitor:view" as const },
  { label: "Manage tickets", description: "Ticket types and sales", href: "/organizer/tickets", icon: Ticket, permission: "ticketType:manage" as const },
  { label: "Check-in scanner", description: "Scan visitor tickets", href: "/organizer/checkin", icon: QrCode, permission: "scanner:use" as const },
  { label: "Payments", description: "Review transactions", href: "/organizer/payments", icon: CreditCard, permission: "payment:view" as const },
  { label: "Event analytics", description: "Sales, registrations and check-ins", href: "/organizer/event-analytics", icon: BarChart3, permission: "event:view" as const },
];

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

  const availableQuickActions = QUICK_ACTIONS.filter((action) => hasOrganizerPermission(user?.roles, action.permission));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Organizer dashboard" description="Manage your events, sales, exhibitors, and visitors from one place."
        actions={
          <>
            {canCreate && (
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

      <section aria-labelledby="quick-actions-heading" className="bg-card border border-border rounded-xl p-4 sm:p-5">
        <div className="mb-4">
          <h2 id="quick-actions-heading" className="text-sm font-semibold">Quick actions</h2>
          <p className="text-xs text-muted-foreground mt-0.5">Jump directly into the workflows you use most.</p>
        </div>
        {availableQuickActions.length > 0 ? (
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
            {availableQuickActions.map((action) => {
              const Icon = action.icon;
              return (
                <Link
                  key={action.href}
                  to={action.href}
                  className="group rounded-lg border border-border/70 p-3 hover:border-primary/40 hover:bg-primary/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <div className="w-9 h-9 rounded-lg bg-primary/10 text-primary flex items-center justify-center mb-3 group-hover:bg-primary/15">
                    <Icon className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <p className="text-sm font-medium leading-tight">{action.label}</p>
                  <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{action.description}</p>
                </Link>
              );
            })}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No dashboard actions are available for your current permissions.</p>
        )}
      </section>

      {/* A brand-new organizer sees only the guide; once a draft exists the widgets come back below it. */}
      {(!showGuide || (anyEvent.data?.events.length ?? 0) > 0) && <ConfigurableDashboard />}

      <PlanUsageCard />

      {!showGuide && <div className="bg-card border border-border rounded-xl p-4 sm:p-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between mb-4">
          <div>
            <h2 className="text-sm font-semibold">Active events</h2>
            <p className="text-xs text-muted-foreground mt-0.5">Your published events, soonest first.</p>
          </div>
          <Button asChild variant="ghost" size="sm" className="h-11 md:h-8 text-xs text-primary self-start sm:self-auto">
            <Link to="/organizer/events">
              View all <ArrowRight className="w-3 h-3 ml-1" />
            </Link>
          </Button>
        </div>

        {visibleEvents.length > 0 ? (
          <div className="space-y-2">
            {visibleEvents.map((event) => (
              <Link
                key={event.id}
                to={`/organizer/events/${event.id}`}
                className="flex items-center justify-between gap-3 p-3 rounded-lg border border-transparent bg-muted/50 hover:bg-muted hover:border-border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 shrink-0 rounded-md bg-primary/10 flex items-center justify-center">
                    <Calendar className="w-4 h-4 text-primary" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-medium truncate">{event.title}</h3>
                    <p className="text-xs text-muted-foreground truncate">
                      {event.city}
                      {event.startDate ? ` • ${new Date(event.startDate).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}` : ""}
                    </p>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <StatusBadge status={event.status.toLowerCase()} />
                  <p className="text-xs text-muted-foreground">{eventTypeLabel(event.eventType)}</p>
                </div>
              </Link>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={Calendar}
            title="No published events"
            description="Create and publish an event to see it here."
            action={
              hasOrganizerPermission(user?.roles, "event:create") ? (
                <Button asChild size="sm">
                  <Link to="/organizer/events/new">Create event</Link>
                </Button>
              ) : undefined
            }
          />
        )}
      </div>}
    </div>
  );
}
