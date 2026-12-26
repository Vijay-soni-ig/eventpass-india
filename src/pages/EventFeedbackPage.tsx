import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import SeoHead from "@/components/SeoHead";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { LoadingState } from "@/components/ui/loading-state";
import { api } from "@/lib/apiClient";
import { formatShortDate } from "@/lib/dateFormat";
import { EventFeedbackForm, type FeedbackAnswer } from "@/components/events/EventFeedbackForm";

type FeedbackPage = {
  event: { id: string; title: string; startDate: string | null; endDate: string | null; organizerName: string | null };
  open: boolean;
  answer: FeedbackAnswer | null;
};

/** Opened from the "How was it?" email the morning after an event. The signed link is the credential; no sign-in. */
export default function EventFeedbackPage() {
  const { token = "" } = useParams();
  const query = useQuery({
    queryKey: ["event-feedback-page", token],
    queryFn: () => api.get<FeedbackPage>(`/api/public/event-feedback?token=${encodeURIComponent(token)}`),
    retry: false,
  });
  const [saved, setSaved] = useState(false);
  // The answer just saved: "Change my answer" reopens the form with it, not with the one loaded first.
  const [latest, setLatest] = useState<FeedbackAnswer | null>(null);

  const save = async (rating: number, comment: string | null) => {
    const result = await api.post<{ answer: FeedbackAnswer }>("/api/public/event-feedback", { token, rating, comment });
    setLatest(result.answer);
    setSaved(true);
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
            ) : saved ? (
              <>
                <CardHeader className="text-center">
                  <CardTitle className="font-display text-2xl">Thank you</CardTitle>
                  <CardDescription>Your answer went to {data.event.organizerName ?? "the organizer"}. You can open this link again to change it.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <Button variant="outline" className="w-full" onClick={() => setSaved(false)}>Change my answer</Button>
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
                    {(latest ?? data.answer) ? " · You answered before; saving replaces it." : ""}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <EventFeedbackForm id="feedback" answer={latest ?? data.answer} onSave={save} />
                </CardContent>
              </>
            )}
        </Card>
      </main>
      <Footer />
    </div>
  );
}
