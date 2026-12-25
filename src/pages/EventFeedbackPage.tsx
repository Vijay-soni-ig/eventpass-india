import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Star } from "lucide-react";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import SeoHead from "@/components/SeoHead";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { LoadingState } from "@/components/ui/loading-state";
import { api, ApiError } from "@/lib/apiClient";
import { formatShortDate } from "@/lib/dateFormat";
import { cn } from "@/lib/utils";

type FeedbackPage = {
  event: { id: string; title: string; startDate: string | null; endDate: string | null; organizerName: string | null };
  open: boolean;
  answer: { rating: number; comment: string | null; updatedAt: string } | null;
};

const RATING_WORDS = ["Poor", "Fair", "Good", "Very good", "Excellent"];
const COMMENT_MAX = 2000;

/** Opened from the "How was it?" email the morning after an event. The signed link is the credential; no sign-in. */
export default function EventFeedbackPage() {
  const { token = "" } = useParams();
  const query = useQuery({
    queryKey: ["event-feedback-page", token],
    queryFn: () => api.get<FeedbackPage>(`/api/public/event-feedback?token=${encodeURIComponent(token)}`),
    retry: false,
  });
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (query.data?.answer) {
      setRating(query.data.answer.rating);
      setComment(query.data.answer.comment ?? "");
    }
  }, [query.data]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (rating < 1) { setError("Choose from 1 to 5 stars."); return; }
    setState("saving");
    setError(null);
    try {
      await api.post("/api/public/event-feedback", { token, rating, comment: comment.trim() || null });
      setState("saved");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "We couldn't save your answer. Please try again.");
      setState("idle");
    }
  };

  const data = query.data;
  const when = data?.event.startDate ? formatShortDate(data.event.startDate) : null;

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <SeoHead title="How was the event? | ExhibitTix" description="Tell the organizer how the event went." robots="noindex, nofollow" />
      <Header />
      <main className="flex-1 flex items-center justify-center py-12 px-4">
        <Card className="w-full max-w-lg">
          {query.isLoading ? <CardContent className="py-10"><LoadingState label="Opening your feedback form..." /></CardContent>
            : query.isError || !data ? (
              <>
                <CardHeader className="text-center">
                  <CardTitle className="font-display text-2xl">Link not valid</CardTitle>
                  <CardDescription>This feedback link doesn't work. Use the link in the email we sent you after the event.</CardDescription>
                </CardHeader>
                <CardContent><Button asChild variant="outline" className="w-full"><Link to="/">Go to ExhibitTix</Link></Button></CardContent>
              </>
            ) : state === "saved" ? (
              <>
                <CardHeader className="text-center">
                  <CardTitle className="font-display text-2xl">Thank you</CardTitle>
                  <CardDescription>Your answer went to {data.event.organizerName ?? "the organizer"}. You can open this link again to change it.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <Button variant="outline" className="w-full" onClick={() => setState("idle")}>Change my answer</Button>
                  <Button asChild className="w-full"><Link to="/events">Find more events</Link></Button>
                </CardContent>
              </>
            ) : !data.open ? (
              <>
                <CardHeader className="text-center">
                  <CardTitle className="font-display text-2xl">Feedback is closed</CardTitle>
                  <CardDescription>{data.event.title} is no longer collecting feedback.</CardDescription>
                </CardHeader>
                <CardContent><Button asChild variant="outline" className="w-full"><Link to="/events">Find more events</Link></Button></CardContent>
              </>
            ) : (
              <>
                <CardHeader>
                  <CardTitle className="font-display text-2xl">How was {data.event.title}?</CardTitle>
                  <CardDescription>
                    {[when, data.event.organizerName ? `by ${data.event.organizerName}` : null].filter(Boolean).join(" · ")}
                    {data.answer ? " · You answered before; saving replaces it." : ""}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <form onSubmit={submit} className="space-y-5" noValidate>
                    <fieldset>
                      <legend className="text-sm font-medium">Your rating</legend>
                      <div className="mt-2 flex gap-1" role="radiogroup" aria-label="Rating from 1 to 5 stars">
                        {[1, 2, 3, 4, 5].map((value) => (
                          <button
                            key={value}
                            type="button"
                            role="radio"
                            aria-checked={rating === value}
                            aria-label={`${value} star${value === 1 ? "" : "s"}: ${RATING_WORDS[value - 1]}`}
                            onClick={() => setRating(value)}
                            className="flex h-11 w-11 items-center justify-center rounded-md transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <Star className={cn("h-7 w-7", value <= rating ? "fill-primary text-primary" : "text-muted-foreground")} aria-hidden="true" />
                          </button>
                        ))}
                      </div>
                      <p className="mt-1 h-5 text-sm text-muted-foreground" aria-live="polite">{rating > 0 ? RATING_WORDS[rating - 1] : ""}</p>
                    </fieldset>
                    <div>
                      <Label htmlFor="feedback-comment">Anything to add? <span className="text-muted-foreground">(optional)</span></Label>
                      <Textarea id="feedback-comment" className="mt-2" rows={4} maxLength={COMMENT_MAX} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="What went well, and what could be better?" />
                      <p className="mt-1 text-xs text-muted-foreground">The organizer sees your name with your answer.</p>
                    </div>
                    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                    <Button type="submit" className="w-full" disabled={state === "saving"}>
                      {state === "saving" && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                      {data.answer ? "Update my answer" : "Send feedback"}
                    </Button>
                  </form>
                </CardContent>
              </>
            )}
        </Card>
      </main>
      <Footer />
    </div>
  );
}
