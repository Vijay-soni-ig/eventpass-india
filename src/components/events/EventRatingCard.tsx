import { useEffect, useRef, useState } from "react";
import { Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/hooks/useAuth";
import { useMyEventFeedback, useSaveMyEventFeedback } from "@/hooks/useMyEventFeedback";
import { cn } from "@/lib/utils";
import { RATING_WORDS } from "@/lib/ratingWords";
import { EventFeedbackForm } from "./EventFeedbackForm";

/**
 * "How was it?" on the event page, once the event is over: people who went rate it here (the same answer as the
 * after-event email's link). Shows nothing to anyone else, or while it loads.
 */
export function EventRatingCard({ eventId, ended, organizerName }: { eventId: string; ended: boolean; organizerName?: string | null }) {
  const { user } = useAuth();
  const { data } = useMyEventFeedback(eventId, ended && !!user);
  const save = useSaveMyEventFeedback(eventId);
  const [editing, setEditing] = useState(false);
  const answer = data?.answer ?? null;
  const showForm = !!data?.open && (editing || !answer);
  // When the card switches between the form and the answer, focus goes to its heading instead of being lost.
  const headingRef = useRef<HTMLHeadingElement>(null);
  const shownForm = useRef<boolean | null>(null);
  useEffect(() => {
    if (!data?.canRate) return;
    if (shownForm.current !== null && shownForm.current !== showForm) headingRef.current?.focus();
    shownForm.current = showForm;
  }, [data?.canRate, showForm]);

  if (!data?.canRate || (!data.open && !data.answer)) return null;
  const organizer = organizerName ?? "the organizer";

  return (
    <Card id="rate" className="scroll-mt-44 short:scroll-mt-4" data-testid="event-rating">
      <CardHeader>
        <CardTitle as="h2" ref={headingRef} tabIndex={-1} className="focus-visible:outline-none">{showForm ? "How was it?" : "Your rating"}</CardTitle>
        <CardDescription>
          {showForm ? `You went to this event. Your rating goes to ${organizer}.`
            : data.open ? `Thanks for telling ${organizer} how it went.` : "Feedback for this event is closed."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {showForm ? (
          <EventFeedbackForm
            id="event-rating"
            answer={answer}
            submitClassName="w-full sm:w-auto"
            onSave={async (rating, comment) => { await save.mutateAsync({ rating, comment }); setEditing(false); }}
            onCancel={answer ? () => setEditing(false) : undefined}
          />
        ) : answer && (
          <div className="space-y-4">
            <div>
              <div className="flex gap-1" role="img" aria-label={`${answer.rating} out of 5 stars: ${RATING_WORDS[answer.rating - 1]}`}>
                {[1, 2, 3, 4, 5].map((value) => <Star key={value} className={cn("h-6 w-6", value <= answer.rating ? "fill-warning text-warning" : "text-muted-foreground")} aria-hidden="true" />)}
              </div>
              <p className="mt-1 text-sm text-muted-foreground">{RATING_WORDS[answer.rating - 1]}</p>
            </div>
            {answer.comment && <p className="whitespace-pre-wrap text-sm">{answer.comment}</p>}
            {data.open && <Button variant="outline" onClick={() => setEditing(true)}>Change my answer</Button>}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
