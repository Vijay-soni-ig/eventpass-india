import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Calendar, Target, Store, AlertCircle, ArrowRight, DollarSign, TrendingUp, Search, SlidersHorizontal, Building2, Ticket } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ExhibitionBrowseCard, ExhibitionBrowseCardSkeleton } from "@/components/exhibitor/ExhibitionBrowseCard";
import { ErrorState } from "@/components/ui/error-state";
import { usePublicEvents } from "@/hooks/usePublicEvents";
import { StatCard } from "@/components/ui/stat-card";
import { useBusiness } from "@/hooks/exhibitor/useBusiness";
import { useParticipations, useMyStallPayments } from "@/hooks/exhibitor/useParticipations";
import { useEventLeadAnalytics } from "@/hooks/exhibitor/useEventLeads";
import { LoadingState } from "@/components/ui/loading-state";
import { getExhibitorProfileCompletion, formatExhibitorCurrency } from "@/lib/exhibitorProfile";
import { useAuth } from "@/hooks/useAuth";
import { hasExhibitorPermissionForBusiness } from "@/lib/permissions";
import { dashboardConfirmed, exhibitorGreeting, netStallSpendDisplay } from "@/lib/exhibitorDashboard";
import { useOnboarding } from "@/hooks/useOnboarding";
import { KycStatusBanner } from "@/components/exhibitor/KycStatusBanner";
import { OnboardingChecklist } from "@/components/exhibitor/OnboardingChecklist";
import { BookingNextSteps } from "@/components/exhibitor/BookingNextSteps";
import { bookingNextActions } from "@/lib/exhibitorBookings";
import { hasPendingExhibitorOnboarding } from "@/lib/exhibitorOnboarding";
import { Reveal } from "@/components/ui/reveal";
import { formatShortDate } from "@/lib/dateFormat";

// Keep dashboard sections independent: an outage in one data source should not
// hide healthy sections or turn failed data into misleading zero values.
export default function Dashboard() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  // Independent of the business/finance queries below: browsing opportunities never waits on them.
  const upcomingQuery = usePublicEvents({ exhibitorEligible: true, sort: "soonest", limit: 6 });
  const businessQuery = useBusiness();
  // Every number below is for the business picked in the selector, like the name, profile and leads.
  const businessId = businessQuery.data?.id;
  const businessReady = !!businessId && !businessQuery.isSelectionRequired;
  const canViewFinancials = hasExhibitorPermissionForBusiness(user?.roles, businessId, "exhibitorPayment:view");
  // Non-blocking: a failed checklist load simply hides the checklist.
  const onboardingQuery = useOnboarding();
  const participationsQuery = useParticipations({ enabled: businessReady, businessId });
  const paymentsQuery = useMyStallPayments({ enabled: businessReady && canViewFinancials, businessId });
  const analyticsQuery = useEventLeadAnalytics({
    enabled: !!businessQuery.data?.id && !businessQuery.isSelectionRequired,
    businessId: businessQuery.data?.id,
  });

  const business = businessQuery.data;
  const participations = participationsQuery.data ?? [];
  const stallPaymentSummary = paymentsQuery.data?.summary;
  const leadAnalytics = analyticsQuery.data;
  const isInitialLoading =
    businessQuery.isLoading ||
    (businessReady && participationsQuery.isLoading) ||
    (businessReady && canViewFinancials && paymentsQuery.isLoading) ||
    (businessReady && analyticsQuery.isLoading);

  if (isInitialLoading) return <LoadingState label="Loading exhibitor dashboard..." />;

  const confirmedParticipations = participations.filter((p) => p.status === "confirmed");
  // Upcoming first (soonest at the top), then ones that have ended; the full list is on My bookings.
  const confirmedShown = dashboardConfirmed(participations);
  const confirmedStallCount = confirmedParticipations.reduce((sum, p) => sum + Math.max(p.stalls?.length ?? 0, p.boothNumber ? 1 : 0), 0);
  // "Active": a stall is reserved, being paid for, or already confirmed.
  const activeBookings = participations.filter((p) => ["stall_reserved", "payment_pending", "confirmed"].includes(p.status));
  const greetingName = business?.companyName || user?.fullName || "Exhibitor";
  const upcoming = upcomingQuery.data?.events ?? [];
  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const q = search.trim();
    navigate(q ? `/exhibitor-dashboard/discover?q=${encodeURIComponent(q)}` : "/exhibitor-dashboard/discover");
  };
  const completeness = businessQuery.data ? getExhibitorProfileCompletion(business) : null;
  const verificationInNextSteps = !participationsQuery.isError && !!business && business.kycWorkflowStatus !== "verified"
    && bookingNextActions(participations, undefined, business.kycWorkflowStatus).actions.some((item) => item.participation.status === "approved");
  const showChecklist = hasPendingExhibitorOnboarding(onboardingQuery.data);
  const formatCurrency = formatExhibitorCurrency;
  // No business yet means nothing booked; otherwise the count is known only once the bookings have loaded.
  const participationCount = !businessQuery.isSelectionRequired && businessQuery.isSuccess && !business
    ? 0
    : businessReady && participationsQuery.isSuccess ? participations.length : null;
  const greeting = exhibitorGreeting({ businessName: business?.companyName, participationCount, accountCreatedAt: user?.createdAt });
  const netStallSpendValue = netStallSpendDisplay({
    selectionRequired: businessQuery.isSelectionRequired,
    roleKnown: !!user?.roles?.platformAdmin || !!user?.roles?.exhibitor.some((m) => m.exhibitorBusinessId === businessId),
    canViewFinancials,
    paymentsError: paymentsQuery.isError,
    netSpend: canViewFinancials ? stallPaymentSummary?.netSpend : null,
    participationCount,
    format: formatCurrency,
  });

  return (
    <div className="space-y-5">
      <section aria-labelledby="exhibitor-welcome" className="rounded-2xl bg-brand-navy p-4 text-on-brand sm:p-5">
        <p className="text-sm text-on-brand">{greeting.title}</p>
        <h1 className="sr-only">Exhibitor dashboard</h1>
        <h2 id="exhibitor-welcome" className="text-xl font-semibold tracking-tight sm:text-2xl">{greetingName}</h2>
        {greeting.isNew && (
          <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-on-brand">{greeting.nextStep.text}</p>
            <Button asChild variant="secondary" size="sm" className="h-11 shrink-0 md:h-9">
              <Link to={greeting.nextStep.to}>{greeting.nextStep.label} <ArrowRight className="ml-1 h-3.5 w-3.5" aria-hidden="true" /></Link>
            </Button>
          </div>
        )}
        <div className="mt-4 grid grid-cols-2 gap-3">
          <div className="rounded-xl bg-primary-foreground/10 p-3">
            <p className="flex items-center gap-1.5 text-xs text-on-brand"><Ticket className="h-3.5 w-3.5" aria-hidden="true" />Active bookings</p>
            <p className="mt-1 text-2xl font-semibold">{participationsQuery.isError || !businessReady ? "—" : activeBookings.length}</p>
          </div>
          <div className="rounded-xl bg-primary-foreground/10 p-3">
            <p className="flex items-center gap-1.5 text-xs text-on-brand"><Building2 className="h-3.5 w-3.5" aria-hidden="true" />Open exhibitions</p>
            <p className="mt-1 text-2xl font-semibold">{upcomingQuery.isError ? "—" : upcomingQuery.data?.total ?? "…"}</p>
          </div>
        </div>
      </section>

      <form onSubmit={submitSearch} role="search" className="flex items-center gap-2 rounded-2xl border border-border bg-card p-2 shadow-sm">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search exhibitions..." aria-label="Search exhibitions" className="h-11 border-0 bg-muted pl-9" />
        </div>
        <Button asChild type="button" variant="outline" size="icon" className="h-11 w-11 shrink-0" aria-label="Open filters">
          <Link to="/exhibitor-dashboard/discover?filters=open"><SlidersHorizontal className="h-4 w-4" /></Link>
        </Button>
      </form>

      {(businessQuery.isError || participationsQuery.isError || (canViewFinancials && paymentsQuery.isError) || (!businessQuery.isSelectionRequired && analyticsQuery.isError)) && (
        <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3.5 space-y-2">
          <div className="flex items-start gap-2 text-sm text-foreground">
            <AlertCircle className="w-4 h-4 text-destructive mt-0.5 shrink-0" />
            <div>
              <p className="font-medium">Some dashboard information couldn't be loaded.</p>
              <p className="text-muted-foreground">Other sections remain available. Retry only the sections that failed.</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {businessQuery.isError && <Button variant="outline" size="sm" onClick={() => void businessQuery.refetch()}>Retry business profile</Button>}
            {participationsQuery.isError && <Button variant="outline" size="sm" onClick={() => void participationsQuery.refetch()}>Retry exhibitions</Button>}
            {canViewFinancials && paymentsQuery.isError && <Button variant="outline" size="sm" onClick={() => void paymentsQuery.refetch()}>Retry payments</Button>}
            {!businessQuery.isSelectionRequired && analyticsQuery.isError && <Button variant="outline" size="sm" onClick={() => void analyticsQuery.refetch()}>Retry lead analytics</Button>}
          </div>
        </div>
      )}

      {!participationsQuery.isError && <BookingNextSteps participations={participations} kycStatus={business?.kycWorkflowStatus} />}

      {businessQuery.isSelectionRequired ? (
        <div className="bg-muted/50 border border-border rounded-lg p-3.5 text-sm text-muted-foreground">
          Choose an active business from the selector above to view its profile completion.
        </div>
      ) : !showChecklist && completeness !== null && completeness < 100 && (
        <div className="bg-warning/10 border border-warning/20 rounded-lg p-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <AlertCircle className="w-4 h-4 text-warning-ink flex-shrink-0" />
            <div>
              <p className="text-sm font-medium text-foreground">Complete your profile</p>
              <p className="text-xs text-muted-foreground">
                {completeness}% complete — help organizers learn more about your business
              </p>
            </div>
          </div>
          <Button asChild variant="outline" size="sm" className="h-11 md:h-8 text-xs">
            <Link to="/exhibitor-dashboard/business/profile">Complete</Link>
          </Button>
        </div>
      )}

      {/* Next steps already says it when an approved booking waits for the verification. */}
      {!businessQuery.isSelectionRequired && !verificationInNextSteps && <KycStatusBanner business={business} />}
      <OnboardingChecklist onboarding={onboardingQuery.data} />

      <Reveal className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard title="Net stall spend" value={netStallSpendValue} icon={DollarSign} />
        <StatCard title="Leads" value={businessQuery.isSelectionRequired ? "Select business" : analyticsQuery.isError ? "Unavailable" : (leadAnalytics?.totalLeads ?? 0)} icon={Target} />
        <StatCard title="Confirmed stalls" value={businessQuery.isSelectionRequired ? "Select business" : participationsQuery.isError ? "Unavailable" : confirmedStallCount} icon={Store} />
        <StatCard title="Conversion rate" value={businessQuery.isSelectionRequired ? "Select business" : analyticsQuery.isError ? "Unavailable" : `${Math.round((leadAnalytics?.conversionRate ?? 0) * 100)}%`} icon={TrendingUp} />
      </Reveal>

      <Reveal step={1}><section aria-labelledby="upcoming-exhibitions" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 id="upcoming-exhibitions" className="text-base font-semibold">Upcoming exhibitions</h2>
          <Link to="/exhibitor-dashboard/discover" className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary hover:underline md:min-h-0">
            View all <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
        {upcomingQuery.isLoading ? (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 3 }).map((_, index) => <ExhibitionBrowseCardSkeleton key={index} />)}</div>
        ) : upcomingQuery.isError ? (
          <ErrorState title="Couldn't load exhibitions" description="Nothing has been changed. Please retry." onRetry={() => void upcomingQuery.refetch()} />
        ) : upcoming.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            <Calendar className="mx-auto mb-2 h-8 w-8 opacity-50" aria-hidden="true" />
            No exhibitions are open for applications right now. Check back soon.
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {upcoming.slice(0, 3).map((event) => <ExhibitionBrowseCard key={event.id} event={event} />)}
          </div>
        )}
      </section></Reveal>

      <Reveal step={2} className="rounded-2xl border border-border bg-card p-4 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-medium">Confirmed exhibitions</h2>
          <Button asChild variant="ghost" size="sm" className="h-11 md:h-7 text-xs text-primary">
            <Link to="/exhibitor-dashboard/participations">
              My bookings <ArrowRight className="w-3 h-3 ml-1" />
            </Link>
          </Button>
        </div>
        <div className="space-y-2">
          {participationsQuery.isError ? (
            <div className="text-center py-6 text-muted-foreground">
              <AlertCircle className="w-8 h-8 mx-auto mb-2 opacity-50" />
              <p className="text-sm">Exhibitions couldn't be loaded.</p>
              <Button onClick={() => void participationsQuery.refetch()} size="sm" className="mt-3 h-8" variant="outline">Retry</Button>
            </div>
          ) : confirmedShown.length > 0 ? (
            confirmedShown.map(({ participation: p, ended }) => (
              <Link key={p.id} to="/exhibitor-dashboard/participations" className="flex items-center justify-between p-3 rounded-xl bg-muted/50 transition-colors duration-fast ease-standard hover:bg-muted">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-md bg-primary/10 flex items-center justify-center"><Calendar className="w-4 h-4 text-primary" /></div>
                  <div>
                    <h3 className="text-sm font-medium">{p.exhibition?.name ?? "Exhibition"}</h3>
                    <p className="text-xs text-muted-foreground">
                      {p.exhibition?.city}
                      {p.exhibition?.startDate ? ` • ${formatShortDate(p.exhibition.startDate)}` : ""}
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  <p className="text-xs text-muted-foreground">
                    {(p.stalls?.length ?? 0) > 1 ? `Stalls ${p.stalls!.map((stall) => stall.code).filter(Boolean).join(", ")}` : `Stall ${p.boothNumber ?? p.stalls?.[0]?.code ?? "—"}`}
                  </p>
                  {ended && <p className="text-xs text-muted-foreground">Ended</p>}
                </div>
              </Link>
            ))
          ) : (
            <div className="text-center py-6 text-muted-foreground">
              <Calendar className="w-8 h-8 mx-auto mb-2 opacity-50" />
              <p className="text-sm">No confirmed exhibitions yet</p>
              <Button asChild size="sm" className="mt-3 h-11 md:h-8" variant="outline"><Link to="/exhibitor-dashboard/discover">Discover exhibitions</Link></Button>
            </div>
          )}
        </div>
      </Reveal>
    </div>
  );
}
