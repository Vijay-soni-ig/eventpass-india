import { useState } from "react";
import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, Building2 } from "lucide-react";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import SeoHead from "@/components/SeoHead";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/error-state";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SavedCopyNote } from "@/components/floorplan/SavedCopyNote";
import { HallPlans } from "@/components/floorplan/HallPlans";
import { StallFinder } from "@/components/floorplan/StallFinder";
import type { FocusRequest } from "@/components/floorplan/focusRequest";
import PublishedFloorPlan from "@/components/PublishedFloorPlan";
import StallFloorPlan from "@/components/StallFloorPlan";
import { ExhibitorApplyCard } from "@/components/exhibition/ExhibitorApplyCard";
import { usePublicEvent } from "@/hooks/usePublicEvents";
import { usePublicExhibition, usePublicFloorPlans } from "@/hooks/usePublicExhibitions";
import { useExhibitorApplication } from "@/hooks/exhibitor/useExhibitorApplication";
import { isUnreachable, loadProblem } from "@/lib/apiClient";
import { mapAnswers, useAnswersFrom } from "@/lib/offlineMap";
import { getPublicEventPath } from "@/lib/publicUrls";
import { eventPlaceLabel } from "@/lib/attendanceMode";

function dateRange(start: string | null, end: string | null) {
  if (!start) return "Date to be announced";
  const format = (value: string) => new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  if (!end || new Date(start).toDateString() === new Date(end).toDateString()) return format(start);
  return `${format(start)} – ${format(end)}`;
}

const STEPS = ["Apply to exhibit", "Verify your business while the organizer reviews it", "Pick your stall and pay"];

/**
 * Exhibit at an exhibition: the hall map with every stall's status and price, and the application. Kept off the
 * visitor's event page, which only links here ("Exhibiting? … See stalls and apply").
 */
export default function EventExhibit() {
  const { id } = useParams<{ id: string }>();
  const { data, isLoading, error, refetch } = usePublicEvent(id, true, true);
  const linkedExhibitionId = data?.linkedExhibitionId ?? undefined;
  const exhibitionQuery = usePublicExhibition(linkedExhibitionId, true);
  const floorPlansQuery = usePublicFloorPlans(linkedExhibitionId, true);
  // The visitor's map keeps these answers on the device, so this page can be showing them too.
  const savedFrom = useAnswersFrom(linkedExhibitionId ? [mapAnswers.exhibition(linkedExhibitionId), mapAnswers.floorPlans(linkedExhibitionId)] : []);
  const application = useExhibitorApplication(linkedExhibitionId);
  const [view, setView] = useState<"map" | "list">("map");
  // A stall chosen on the organizer's own website arrives in the link and is shown on the map.
  const [searchParams] = useSearchParams();
  const [found, setFound] = useState<FocusRequest | null>(() => {
    const stallId = searchParams.get("stall");
    return stallId ? { stallId, token: 1, byKeyboard: false } : null;
  });

  const loading = isLoading || (Boolean(linkedExhibitionId) && (exhibitionQuery.isLoading || floorPlansQuery.isLoading));
  if (loading) return <div className="min-h-screen"><Header /><main className="container mx-auto px-4 min-h-[calc(100dvh-10rem)] flex flex-col justify-center space-y-5"><Skeleton className="h-10 w-2/3" /><Skeleton className="h-96 w-full" /></main><Footer /></div>;
  const unreachable = !!error && isUnreachable(error);
  if (!data && unreachable) return <div className="min-h-screen"><Header /><main className="container mx-auto px-4 py-20"><ErrorState centered title="Could not load this event" description={loadProblem(error)} onRetry={() => refetch()} /></main><Footer /></div>;
  if ((error && !unreachable) || !data) return <div className="min-h-screen"><Header /><main className="container mx-auto px-4 py-20"><ErrorState centered title="Event not found" description="This event may no longer be public." onRetry={() => refetch()} /></main><Footer /></div>;
  // Only an exhibition has stalls; any other event's link goes back to its page.
  if (!linkedExhibitionId) return <Navigate to={getPublicEventPath(data.event.id)} replace />;

  const { event } = data;
  const exhibition = exhibitionQuery.data;
  const floorPlans = floorPlansQuery.data ?? [];
  const stalls = floorPlans.length > 0 ? floorPlans.flatMap((plan) => plan.objects.map((object) => object.stall)) : exhibition?.stalls ?? [];
  const eventPath = getPublicEventPath(event.id);
  const canApply = !data.ended && application.canApply && !application.applicationStatus;
  const back = <Link to={eventPath} className="mb-6 inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" aria-hidden="true" />Back to event</Link>;

  return <div className="min-h-screen bg-muted/30">
    <SeoHead title={`Exhibit at ${event.title} | ExhibitTix`} description={`Stalls, prices and how to apply to exhibit at ${event.title}.`.slice(0, 160)} canonicalUrl={`${eventPath}/exhibit`} />
    <Header />
    <main className="container mx-auto px-4 py-8">
      {back}
      <h1 className="font-display text-3xl font-semibold leading-tight">Exhibit at {event.title}</h1>
      <p className="mt-2 text-muted-foreground">
        {dateRange(event.startDate, event.endDate)} · {eventPlaceLabel(event, "Venue TBA")}
      </p>
      <div className={savedFrom === null ? undefined : "mt-6"}>
        <SavedCopyNote from={savedFrom} what="page" hint="Stalls may have been taken since, and applying needs internet." />
      </div>

      {data.ended ? (
        <div className="mt-8 rounded-2xl border bg-card p-6" data-testid="exhibit-ended">
          <h2 className="font-display text-xl font-semibold">This event has ended</h2>
          <p className="mt-1 text-sm text-muted-foreground">Applications to exhibit are closed.</p>
          <Button asChild className="mt-4"><Link to="/events">Browse upcoming events</Link></Button>
        </div>
      ) : <>
        <ol className="mt-6 flex flex-wrap gap-3" aria-label="How exhibiting works">
          {STEPS.map((step, index) => (
            <li key={step} className="flex items-center gap-3 rounded-xl border bg-card px-4 py-3 text-sm">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-on-brand" aria-hidden="true">{index + 1}</span>
              {step}
            </li>
          ))}
        </ol>

        <div className="mt-8 grid gap-8 lg:grid-cols-3">
          <section className="min-w-0 space-y-4 rounded-2xl border bg-card p-4 md:p-6 lg:col-span-2" aria-labelledby="exhibit-stalls">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="exhibit-stalls" className="font-display text-xl font-semibold">Stalls</h2>
              {floorPlans.length > 0 && (
                <Tabs value={view} onValueChange={(value) => { setFound(null); setView(value as "map" | "list"); }}>
                  <TabsList>
                    <TabsTrigger value="map" aria-controls="exhibit-stall-choices">Map view</TabsTrigger>
                    <TabsTrigger value="list" aria-controls="exhibit-stall-choices">List view</TabsTrigger>
                  </TabsList>
                </Tabs>
              )}
            </div>
            <div id="exhibit-stall-choices" className="min-w-0 space-y-4" {...(floorPlans.length > 0 ? { role: "tabpanel", "aria-label": view === "map" ? "Stalls on the map" : "Stalls in a list" } : {})}>
            {floorPlans.length > 0 && !floorPlansQuery.isError && !exhibitionQuery.isError && (
              <StallFinder floorPlans={floorPlans} onShow={(stallId, byKeyboard) => { setView("map"); setFound({ stallId, token: Date.now(), byKeyboard }); }} />
            )}
            {exhibitionQuery.isError || floorPlansQuery.isError ? (
              <ErrorState title="Couldn't load stalls" description={loadProblem(exhibitionQuery.error ?? floorPlansQuery.error)} onRetry={() => { void exhibitionQuery.refetch(); void floorPlansQuery.refetch(); }} />
            ) : stalls.length === 0 ? (
              <p className="text-sm text-muted-foreground">The organizer hasn't published stalls yet. You can still apply; you'll pick a stall once they're listed.</p>
            ) : floorPlans.length > 0 && view === "map" ? (
              <HallPlans floorPlans={floorPlans} focusStallId={found?.stallId} focusToken={found?.token}>
                {(plan) => <PublishedFloorPlan floorPlan={plan} focusStall={found} hideTitle canApply={canApply || !!application.applicationStatus} onApply={canApply ? application.apply : undefined} applyPending={application.applying} />}
              </HallPlans>
            ) : (
              <StallFloorPlan exhibitionId={linkedExhibitionId} hideTitle stalls={exhibition?.stalls ?? []} canApply={canApply || !!application.applicationStatus} onApply={canApply ? application.apply : undefined} applyPending={application.applying} />
            )}
            </div>
          </section>

          <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
            {canApply || application.applicationStatus ? <ExhibitorApplyCard application={application} title="Apply to exhibit" headingLevel="h2" /> : (
              <div className="rounded-2xl border bg-card p-5">
                <h2 className="flex items-center gap-2 font-semibold"><Building2 className="h-4 w-4 text-primary" aria-hidden="true" />Exhibit with a business account</h2>
                <p className="mt-2 text-sm text-muted-foreground">This account can't apply to exhibit. Log in with your exhibitor account to apply.</p>
                <Button asChild variant="outline" className="mt-4 w-full"><Link to="/how-exhibitions-work">How exhibiting works</Link></Button>
              </div>
            )}
          </aside>
        </div>
      </>}
    </main>
    <Footer />
  </div>;
}
