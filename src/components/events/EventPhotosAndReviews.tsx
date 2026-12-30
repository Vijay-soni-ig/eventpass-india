import { useState } from "react";
import { Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { PublicEventTestimonial } from "@/types/event";
import { cn } from "@/lib/utils";
import { RATING_WORDS } from "@/lib/ratingWords";
import { EventPhotos } from "@/components/events/EventPhotos";
import { ReportCommentButton } from "@/components/events/ReportCommentButton";

interface Photo { id: string; imageUrl: string; altText: string | null; caption: string | null }

/**
 * What it looks like and what people said, together: three photos, and one comment with the rest a press away.
 * The comments are from people who went, picked by the organizer. Renders nothing without photos and comments.
 */
export function EventPhotosAndReviews({ photos, eventName, testimonials, organizerName, returnTo }: {
  photos?: Photo[];
  eventName: string;
  testimonials?: PublicEventTestimonial[];
  organizerName: string;
  returnTo: string;
}) {
  const [all, setAll] = useState(false);
  const media = photos ?? [];
  const reviews = testimonials ?? [];
  if (media.length === 0 && reviews.length === 0) return null;
  return (
    <Card id="gallery" className="scroll-mt-44 short:scroll-mt-4">
      <CardHeader><CardTitle as="h2">{media.length === 0 ? "Reviews" : reviews.length === 0 ? "Photos" : "Photos and reviews"}</CardTitle></CardHeader>
      <CardContent className="space-y-5">
        {media.length > 0 && <EventPhotos media={media} exhibitionName={eventName} />}
        {reviews.length > 0 && (
          <div className="space-y-3" data-testid="event-testimonials">
            <ul className="divide-y">
              {reviews.map((item, index) => (
                <li key={item.id} hidden={index > 0 && !all} className="min-w-0 space-y-3 py-4 first:pt-0 last:pb-0">
                  <figure className="space-y-1.5">
                    <div className="flex gap-0.5" role="img" aria-label={`${item.rating} out of 5 stars: ${RATING_WORDS[item.rating - 1]}`}>
                      {[1, 2, 3, 4, 5].map((value) => <Star key={value} className={cn("h-4 w-4", value <= item.rating ? "fill-warning text-warning" : "text-muted-foreground")} aria-hidden="true" />)}
                    </div>
                    <blockquote className="whitespace-pre-line break-words">{item.comment}</blockquote>
                    <figcaption className="text-sm text-muted-foreground">{item.name ?? "Attendee"}</figcaption>
                  </figure>
                  {item.reply && (
                    <div className="rounded-lg bg-muted/50 p-3 text-sm" data-testid="event-testimonial-reply">
                      <p className="font-medium">Reply from {organizerName}</p>
                      <p className="mt-1 whitespace-pre-line break-words text-muted-foreground">{item.reply}</p>
                    </div>
                  )}
                  {(all || reviews.length === 1) && <ReportCommentButton feedbackId={item.id} author={item.name ?? "Attendee"} returnTo={returnTo} />}
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">Reviews are from people who went, chosen by the organizer.</p>
            {reviews.length > 1 && <Button type="button" variant="outline" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer reviews" : `See all ${reviews.length} reviews`}</Button>}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
