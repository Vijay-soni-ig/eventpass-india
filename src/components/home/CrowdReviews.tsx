import { Link } from "react-router-dom";
import { ArrowRight, Star } from "lucide-react";
import { EventPhoto } from "@/components/home/EventPhoto";
import { HomeSection } from "@/components/home/HomeSection";
import type { HomeReview, HomeReviews } from "@/hooks/useHomepage";
import { eventDayLabel } from "@/lib/homePage";
import { getPublicEventPath } from "@/lib/publicUrls";
import { cn } from "@/lib/utils";

function Stars({ rating, className }: { rating: number; className?: string }) {
  return (
    <span className={cn("flex gap-0.5", className)}>
      <span className="sr-only">{rating} out of 5 stars</span>
      {[1, 2, 3, 4, 5].map((n) => <Star key={n} className={cn("h-4 w-4", n <= Math.round(rating) ? "fill-current" : "opacity-40")} aria-hidden="true" />)}
    </span>
  );
}

function By({ review, avatarClassName }: { review: HomeReview; avatarClassName: string }) {
  const name = review.name ?? "A visitor";
  return (
    <div className="flex min-w-0 items-center gap-3 text-sm">
      <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-full font-display font-semibold", avatarClassName)} aria-hidden="true">{name.charAt(0).toUpperCase()}</span>
      <span className="min-w-0">
        <span className="block font-semibold">{name}</span>
        <Link to={getPublicEventPath(review.event.id)} className="line-clamp-2 underline-offset-4 hover:underline">{review.event.title}</Link>
      </span>
    </div>
  );
}

/** Comments organizers picked from people whose visit was checked, with the score over every answer, good and bad. */
export function CrowdReviews({ reviews }: { reviews: HomeReviews | null }) {
  if (!reviews || reviews.quotes.length < 3) return null;
  const [lead, ticket, wide] = reviews.quotes;
  return (
    <HomeSection id="home-reviews" title="Straight from the crowd" subtitle="People who went, on the events they loved." link={{ to: "/events?when=past&sort=rating", label: "Read more reviews" }}>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-[2fr_1fr_1.1fr] lg:grid-rows-[auto_auto]">
        <figure className="relative col-span-2 flex min-h-[26rem] flex-col justify-end overflow-hidden rounded-3xl text-on-brand lg:col-span-1 lg:row-span-2">
          <EventPhoto src={lead.event.coverImageUrl} category={lead.event.category} sizes="(min-width: 1024px) 50vw, 100vw" className="absolute inset-0 h-full w-full object-cover" />
          <div className="absolute inset-0 bg-gradient-to-t from-brand-navy-deep via-brand-navy-deep/80 to-transparent" aria-hidden="true" />
          <div className="relative p-5 sm:p-8">
            <span className="block h-12 font-display text-8xl font-semibold leading-none text-sun sm:h-14" aria-hidden="true">&ldquo;</span>
            <blockquote className="max-w-xl font-display text-xl font-semibold leading-snug sm:text-2xl">{lead.comment}</blockquote>
            <figcaption className="mt-5 flex flex-wrap items-center justify-between gap-4">
              <By review={lead} avatarClassName="bg-sun text-sun-foreground" />
              {lead.next && (
                <Link to={getPublicEventPath(lead.next.id)} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-on-brand px-4 text-sm font-semibold text-brand-navy transition-transform duration-fast ease-standard hover:scale-[1.03] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-brand motion-reduce:transform-none">
                  Their next event: {eventDayLabel(lead.next.startDate)}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              )}
            </figcaption>
          </div>
        </figure>

        <div className="rounded-3xl bg-sun p-4 text-sun-foreground sm:p-6">
          <p className="font-display text-5xl font-semibold leading-none sm:text-6xl">{reviews.average.toFixed(1)}</p>
          <Stars rating={reviews.average} className="mt-2" />
          <p className="mt-2 text-sm">from {reviews.count.toLocaleString("en-IN")} visitors who were there</p>
          <ul className="mt-3 space-y-1.5" aria-label="How the stars are spread">
            {reviews.bars.map((bar) => (
              <li key={bar.stars} className="flex items-center gap-2 text-xs font-semibold">
                <span aria-hidden="true">{bar.stars}</span>
                <span className="sr-only">{bar.stars} stars: {bar.percent}%</span>
                <span className="h-2 flex-1 overflow-hidden rounded-full bg-card/60" aria-hidden="true"><span className="block h-full rounded-full bg-sun-foreground" style={{ width: `${bar.percent}%` }} /></span>
              </li>
            ))}
          </ul>
        </div>

        <figure className="relative flex flex-col rounded-3xl bg-tile-2 p-4 text-on-brand sm:p-6 md:rotate-1">
          <Stars rating={ticket.rating} className="text-sun" />
          <blockquote className="mt-3 flex-1 font-display text-base font-semibold leading-snug sm:text-lg">{ticket.comment}</blockquote>
          {/* The tear line of a ticket. */}
          <div className="relative -mx-4 my-4 border-t-2 border-dashed border-on-brand/50 before:absolute before:-left-3 before:-top-3 before:h-6 before:w-6 before:rounded-full before:bg-background after:absolute after:-right-3 after:-top-3 after:h-6 after:w-6 after:rounded-full after:bg-background sm:-mx-6" aria-hidden="true" />
          <figcaption><By review={ticket} avatarClassName="hidden bg-on-brand/20 sm:flex" /></figcaption>
        </figure>

        <figure className="col-span-2 flex overflow-hidden rounded-3xl bg-tile-5 text-on-brand">
          <EventPhoto src={wide.event.coverImageUrl} category={wide.event.category} sizes="(min-width: 1024px) 20vw, 35vw" className="w-1/3 object-cover [clip-path:ellipse(95%_130%_at_0_50%)]" />
          <div className="flex flex-1 flex-col p-4 sm:p-6">
            <Stars rating={wide.rating} className="text-sun" />
            <blockquote className="mb-4 mt-2.5 flex-1 font-display text-base font-semibold leading-snug sm:text-lg">{wide.comment}</blockquote>
            <figcaption><By review={wide} avatarClassName="bg-on-brand/20" /></figcaption>
          </div>
        </figure>
      </div>
    </HomeSection>
  );
}
