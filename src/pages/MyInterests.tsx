import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight, Star } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { InterestsDialog } from "@/components/account/InterestsDialog";
import { AccountPageHeading, VisitorAccountLayout } from "@/components/account/VisitorAccountLayout";
import { EventListCard } from "@/components/events/EventListCard";
import { EventGridSkeleton } from "@/components/events/EventGridSkeleton";
import { ACCOUNT_EVENT_GRID } from "@/components/events/EventTile";
import { HomeEventCard } from "@/components/home/HomeEventCard";
import { SWIPE_ROW } from "@/components/home/HomeSection";
import { useMyInterestedEvents, type InterestChoice } from "@/hooks/useEventInterest";
import { useClearViewingHistory, usePickedForYou, useVisitorPreferences } from "@/hooks/usePersonalization";
import { usePublicEventCategories } from "@/hooks/usePublicEvents";
import { quickFilterChip } from "@/lib/quickFilterChip";
import { cn } from "@/lib/utils";

function hasEnded(startDate: string | null, endDate: string | null): boolean {
  const last = endDate ?? startDate;
  if (!last) return false;
  const today = new Date().toISOString().slice(0, 10);
  return last.slice(0, 10) < today;
}

const LISTS: { choice: InterestChoice; label: string; empty: string; hint: string }[] = [
  { choice: "INTERESTED", label: "Interested", empty: "Nothing here yet", hint: "Tap “I'm interested” on any event to keep it here." },
  { choice: "GOING", label: "Going", empty: "No event marked Going", hint: "Tap your answer on an event page and choose Going." },
  { choice: "NOT_FOR_ME", label: "Not for me", empty: "Nothing here", hint: "Events you turn down come here, so you can change your mind." },
];

/** One place for a visitor's answers on events, what they look for, and what is picked from it. */
export default function MyInterests() {
  const [list, setList] = useState(LISTS[0]);
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState(false);
  const query = useMyInterestedEvents(list.choice, page);
  const data = query.data;
  const preferences = useVisitorPreferences();
  const categories = usePublicEventCategories();
  const picked = usePickedForYou();
  const clear = useClearViewingHistory();
  const confirm = useConfirm();

  const industries = (preferences.data?.preferredCategoryIds ?? []).map((id) => categories.data?.categories.find((item) => item.id === id)?.name).filter((name): name is string => !!name);
  const told = [...(preferences.data?.lookingFor ?? []), ...industries, ...(preferences.data?.preferredCities ?? [])];

  const clearHistory = async () => {
    const yes = await confirm({
      title: "Clear your viewing history?",
      description: "We forget which events you looked at. Your answers, saved events and tickets stay.",
      confirmLabel: "Clear history",
    });
    if (yes) clear.mutate(undefined, { onSuccess: () => toast.success("Your viewing history is cleared"), onError: () => toast.error("Couldn't clear it. Please try again.") });
  };

  return (
    <VisitorAccountLayout>
      <AccountPageHeading title="My interests" description="Your answers on events, and what we pick for you. Only you see this page." />

      <section aria-label="What you look for" className="mb-8 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-sun-soft p-4 text-sun-foreground sm:px-5">
        <div className="min-w-0 flex-1 basis-60">
          <h2 className="font-semibold">What you look for</h2>
          <p className="break-words text-sm">{told.length > 0 ? told.join(", ") : "Tell us, and we show the events and stalls that fit."}</p>
        </div>
        <Button variant={told.length > 0 ? "outline" : "default"} onClick={() => setEditing(true)}>{told.length > 0 ? "Change" : "Say what I look for"}</Button>
      </section>
      <InterestsDialog open={editing} onOpenChange={setEditing} />

      <div role="group" aria-label="Your answers" className="mb-5 flex flex-wrap gap-2">
        {LISTS.map((item) => (
          <button key={item.choice} type="button" aria-pressed={item === list} className={quickFilterChip(item === list)} onClick={() => { setList(item); setPage(1); }}>{item.label}</button>
        ))}
      </div>

      {query.isError ? (
        <ErrorState title="Couldn't load your list" description="Please try again." onRetry={() => query.refetch()} />
      ) : query.isLoading ? (
        <EventGridSkeleton count={4} className={ACCOUNT_EVENT_GRID} />
      ) : !data || data.items.length === 0 ? (
        <EmptyState icon={Star} title={list.empty} description={list.hint} action={list.choice === "NOT_FOR_ME" ? undefined : <Button variant="outline" asChild><Link to="/events">Explore events</Link></Button>} />
      ) : (
        <>
          <ul className={ACCOUNT_EVENT_GRID}>
            {data.items.map(({ id, event }) => <EventListCard key={id} event={event} ended={hasEnded(event.startDate, event.endDate)} />)}
          </ul>
          {data.total > data.pageSize && (
            <div className="mt-8 flex items-center justify-center gap-3">
              <Button variant="outline" size="sm" className="gap-1" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1}><ChevronLeft className="h-4 w-4" aria-hidden="true" />Previous</Button>
              <span className="text-sm text-muted-foreground">Page {data.page} of {Math.ceil(data.total / data.pageSize)}</span>
              <Button variant="outline" size="sm" className="gap-1" onClick={() => setPage((p) => p + 1)} disabled={page * data.pageSize >= data.total}>Next<ChevronRight className="h-4 w-4" aria-hidden="true" /></Button>
            </div>
          )}
        </>
      )}

      {!!picked.data?.items.length && (
        <section aria-labelledby="picked-heading" className="mt-10">
          <div className="mb-4 flex items-center justify-between gap-4">
            <h2 id="picked-heading" className="font-display text-xl font-semibold sm:text-2xl">Picked for you</h2>
            <Link to="/events" className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline">See all<span className="sr-only"> events</span></Link>
          </div>
          <ul className={cn(SWIPE_ROW, "md:grid-cols-3 xl:grid-cols-4")}>
            {picked.data.items.slice(0, 8).map((event) => <HomeEventCard key={event.eventId ?? event.id} event={event} />)}
          </ul>
        </section>
      )}

      <p className="mt-10 border-t border-border pt-4 text-sm text-muted-foreground">
        We remember the events you look at to pick better ones.{" "}
        <button type="button" className="min-h-11 font-medium text-primary hover:underline" disabled={clear.isPending} onClick={() => void clearHistory()}>Clear my viewing history</button>
      </p>
    </VisitorAccountLayout>
  );
}
