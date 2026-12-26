import { useEffect, useRef, useState } from "react";
import { Loader2, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/apiClient";
import { cn } from "@/lib/utils";
import { RATING_WORDS } from "@/lib/ratingWords";

const COMMENT_MAX = 2000;

export type FeedbackAnswer = { rating: number; comment: string | null; updatedAt: string };

/**
 * The after-event "How was it?" form: 1 to 5 stars and an optional comment. Used by the email link page and by the
 * event page; each gives its own save call.
 */
export function EventFeedbackForm({ id, answer, onSave, onCancel, submitClassName = "w-full" }: {
  /** Prefix for the field ids, so two forms never share one. */
  id: string;
  answer: FeedbackAnswer | null;
  onSave: (rating: number, comment: string | null) => Promise<void>;
  /** Shown as "Cancel" next to the submit button: leave without saving. */
  onCancel?: () => void;
  submitClassName?: string;
}) {
  const [rating, setRating] = useState(answer?.rating ?? 0);
  const [comment, setComment] = useState(answer?.comment ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (answer) {
      setRating(answer.rating);
      setComment(answer.comment ?? "");
    }
  }, [answer]);

  // One Tab stop for the stars; arrow keys move between them, as in any radio group.
  const starRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const onStarKey = (event: React.KeyboardEvent, value: number) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowUp" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : 0;
    const next = event.key === "Home" ? 1 : event.key === "End" ? 5 : step ? Math.min(5, Math.max(1, value + step)) : 0;
    if (!next) return;
    event.preventDefault();
    setRating(next);
    starRefs.current[next - 1]?.focus();
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (rating < 1) { setError("Choose from 1 to 5 stars."); return; }
    setSaving(true);
    setError(null);
    try {
      await onSave(rating, comment.trim() || null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "We couldn't save your answer. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      <fieldset>
        <legend className="text-sm font-medium">Your rating</legend>
        <div className="mt-2 flex gap-1" role="radiogroup" aria-label="Rating from 1 to 5 stars">
          {[1, 2, 3, 4, 5].map((value) => (
            <button
              key={value}
              ref={(element) => { starRefs.current[value - 1] = element; }}
              type="button"
              tabIndex={value === (rating || 1) ? 0 : -1}
              onKeyDown={(event) => onStarKey(event, value)}
              role="radio"
              aria-checked={rating === value}
              aria-label={`${value} star${value === 1 ? "" : "s"}: ${RATING_WORDS[value - 1]}`}
              onClick={() => setRating(value)}
              className="flex h-11 w-11 items-center justify-center rounded-md transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Star className={cn("h-7 w-7", value <= rating ? "fill-warning text-warning" : "text-muted-foreground")} aria-hidden="true" />
            </button>
          ))}
        </div>
        <p className="mt-1 h-5 text-sm text-muted-foreground" aria-live="polite">{rating > 0 ? RATING_WORDS[rating - 1] : ""}</p>
      </fieldset>
      <div>
        <Label htmlFor={`${id}-comment`}>Anything to add? <span className="text-muted-foreground">(optional)</span></Label>
        <Textarea id={`${id}-comment`} className="mt-2" rows={4} maxLength={COMMENT_MAX} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="What went well, and what could be better?" />
        <p className="mt-1 text-xs text-muted-foreground">The organizer sees your name with your answer, and may show your comment on the event page with your first name and last initial.</p>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className={submitClassName} disabled={saving}>
          {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
          {answer ? "Update my answer" : "Send feedback"}
        </Button>
        {onCancel && <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>Cancel</Button>}
      </div>
    </form>
  );
}
