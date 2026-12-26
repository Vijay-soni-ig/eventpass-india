import { Star } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { PublicEventTestimonial } from "@/types/event";
import { cn } from "@/lib/utils";
import { RATING_WORDS } from "@/lib/ratingWords";

/** "What people said": comments from people who went, picked by the organizer. Renders nothing without any. */
export function EventTestimonials({ testimonials }: { testimonials: PublicEventTestimonial[] | undefined }) {
  if (!testimonials?.length) return null;
  return (
    <Card id="reviews" className="scroll-mt-44" data-testid="event-testimonials">
      <CardHeader>
        <CardTitle as="h2">What people said</CardTitle>
        <CardDescription>From people who went, shared by the organizer.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="grid gap-4 sm:grid-cols-2">
          {testimonials.map((item) => (
            <li key={item.id} className="min-w-0 rounded-xl border p-4">
              <figure className="space-y-2">
                <div className="flex gap-0.5" role="img" aria-label={`${item.rating} out of 5 stars: ${RATING_WORDS[item.rating - 1]}`}>
                  {[1, 2, 3, 4, 5].map((value) => <Star key={value} className={cn("h-4 w-4", value <= item.rating ? "fill-warning text-warning" : "text-muted-foreground")} aria-hidden="true" />)}
                </div>
                <blockquote className="whitespace-pre-line break-words text-sm">{item.comment}</blockquote>
                <figcaption className="text-sm text-muted-foreground">{item.name ?? "Attendee"}</figcaption>
              </figure>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
