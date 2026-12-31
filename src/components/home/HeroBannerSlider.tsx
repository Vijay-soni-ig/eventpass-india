import { useCallback, useEffect, useRef, useState } from "react";
import { trackBannerClick } from "@/lib/bannerClicks";
import { Link } from "react-router-dom";
import { CalendarDays, ChevronLeft, ChevronRight, MapPin, Pause, Play } from "lucide-react";
import { eventDayLabel } from "@/lib/homePage";
import { formatPlace } from "@/lib/place";
import { cn, resolveAssetUrl } from "@/lib/utils";
import { getPublicEventPath } from "@/lib/publicUrls";

export interface HeroSlide {
  id: string;
  imageUrl: string;
  /** What the picture shows, for people who cannot see it. Also the link's accessible name. */
  alt: string;
  eventId?: string;
  /** What the banner sells, read from the event itself. Without it (the plain brand picture) the banner invites to browse. */
  event?: { title: string; startDate: string | null; venue: string | null; city: string | null; price: string | null };
  /** Why it is here, in words the page can stand behind ("Featured this week"). A paid one always says "Sponsored" instead. */
  tag?: string;
  /** Paid placement: shown with a small "Sponsored" tag so it is never mistaken for an editorial pick. */
  sponsored?: boolean;
  /** Used when there is no event to open (the plain brand picture). */
  href?: string;
  /** Set for an organizer's homepage banner, whose clicks are counted for them. */
  bannerId?: string;
}

interface HeroBannerSliderProps {
  slides: HeroSlide[];
  /** Milliseconds each slide stays; 0 turns autoplay off. */
  intervalMs?: number;
}

/** True when the visitor asked their system for less motion; the slider then never moves by itself. */
function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** One colour per slide, so moving on looks like moving on. White text meets AA on all of them. */
const PANELS = ["from-tile-2 to-tile-1", "from-tile-6 to-tile-3", "from-tile-4 to-tile-2", "from-tile-6 to-tile-5"] as const;

/**
 * The homepage banner. Each slide sells one event: its name, day, place and price on a colour panel with one button, and
 * its picture beside it (above it on a phone). The words come from the event, never from the picture. It advances by
 * itself, pauses on hover, focus or when the visitor pauses it, never moves for people who prefer reduced motion, and
 * works with arrows, dots, a swipe and the keyboard.
 */
export function HeroBannerSlider({ slides, intervalMs = 6000 }: HeroBannerSliderProps) {
  const [index, setIndex] = useState(0);
  const [hovering, setHovering] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const [reduceMotion] = useState(prefersReducedMotion);
  const track = useRef<HTMLDivElement | null>(null);
  const items = useRef<(HTMLDivElement | null)[]>([]);
  const frame = useRef<number | null>(null);
  const count = slides.length;

  // A slide set that shrinks must not leave the index pointing past its end.
  useEffect(() => {
    if (index >= count) setIndex(0);
  }, [count, index]);

  const scrollTo = useCallback(
    (to: number) => {
      const box = track.current;
      const item = items.current[to];
      if (!box || !item) return;
      const left = item.offsetLeft - (box.clientWidth - item.clientWidth) / 2;
      if (typeof box.scrollTo === "function") box.scrollTo({ left, behavior: reduceMotion ? "auto" : "smooth" });
      else box.scrollLeft = left;
    },
    [reduceMotion],
  );

  const go = useCallback(
    (to: number) => {
      const next = ((to % count) + count) % count;
      setIndex(next);
      scrollTo(next);
    },
    [count, scrollTo],
  );

  // A swipe or a drag moves the scroll position itself; the index follows whichever picture is nearest the middle.
  const onScroll = () => {
    if (frame.current !== null) return;
    frame.current = window.requestAnimationFrame(() => {
      frame.current = null;
      const box = track.current;
      if (!box) return;
      const middle = box.scrollLeft + box.clientWidth / 2;
      let best = 0;
      let bestDistance = Number.POSITIVE_INFINITY;
      items.current.forEach((item, i) => {
        if (!item) return;
        const distance = Math.abs(item.offsetLeft + item.clientWidth / 2 - middle);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = i;
        }
      });
      setIndex(best);
    });
  };

  useEffect(
    () => () => {
      if (frame.current !== null) window.cancelAnimationFrame(frame.current);
    },
    [],
  );

  // Start with the first picture centred, not flush left.
  useEffect(() => {
    const box = track.current;
    const first = items.current[0];
    if (box && first) box.scrollLeft = first.offsetLeft - (box.clientWidth - first.clientWidth) / 2;
  }, [count]);

  const autoplay = count > 1 && intervalMs > 0 && !reduceMotion && !userPaused && !hovering && !focusWithin;
  useEffect(() => {
    if (!autoplay) return;
    const timer = window.setTimeout(() => go(index + 1), intervalMs);
    return () => window.clearTimeout(timer);
  }, [autoplay, index, intervalMs, go]);

  if (count === 0) return null;

  const arrow =
    "absolute top-[calc(50%-1rem)] z-10 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-background text-foreground shadow-lg transition-colors hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary md:flex";

  return (
    <section
      aria-roledescription="carousel"
      aria-label="Featured events"
      className="relative pt-3 sm:pt-5"
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => setHovering(false)}
      onFocus={() => setFocusWithin(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocusWithin(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") go(index - 1);
        if (e.key === "ArrowRight") go(index + 1);
      }}
    >
      <div
        ref={track}
        onScroll={onScroll}
        className="container mx-auto flex snap-x snap-mandatory gap-4 overflow-x-auto scroll-smooth px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden motion-reduce:scroll-auto"
      >
        {slides.map((slide, i) => {
          const to = slide.eventId ? getPublicEventPath(slide.eventId) : slide.href;
          const place = slide.event ? formatPlace(slide.event.venue, slide.event.city) : "";
          return (
            <div
              key={slide.id}
              ref={(el) => {
                items.current[i] = el;
              }}
              role="group"
              aria-roledescription="slide"
              aria-label={`${i + 1} of ${count}`}
              aria-hidden={i !== index}
              className={cn("relative flex w-full shrink-0 snap-center flex-col overflow-hidden rounded-3xl bg-gradient-to-br text-on-brand md:block md:h-96 lg:h-[26rem]", PANELS[i % PANELS.length])}
            >
              <img
                src={resolveAssetUrl(slide.imageUrl)}
                alt={slide.alt}
                className="h-44 w-full object-cover [clip-path:ellipse(95%_100%_at_50%_0)] sm:h-56 md:absolute md:inset-y-0 md:right-0 md:h-full md:w-3/5 md:[clip-path:ellipse(88%_120%_at_90%_45%)]"
                // Only the first picture is needed to paint the page; the rest load as the visitor gets to them.
                loading={i === 0 ? "eager" : "lazy"}
                // React 18 only passes this attribute through in lower case.
                {...(i === 0 ? ({ fetchpriority: "high" } as Record<string, string>) : {})}
                decoding="async"
                draggable={false}
              />
              <div className="relative flex flex-1 flex-col items-start px-5 pb-6 pt-4 md:h-full md:w-1/2 md:justify-center md:p-12 lg:w-[47%]">
                {slide.sponsored ? (
                  <span data-sponsored-label className="rounded-full border border-on-brand/40 bg-on-brand/15 px-3 py-1 text-sm font-medium">Sponsored</span>
                ) : slide.tag ? (
                  <span className="rounded-full border border-on-brand/40 bg-on-brand/15 px-3 py-1 text-sm font-medium">{slide.tag}</span>
                ) : null}
                <p className="mt-3 line-clamp-3 font-display text-2xl font-semibold leading-tight sm:text-3xl lg:text-4xl">{slide.event?.title ?? "Find something great to do"}</p>
                {slide.event && (
                  <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm font-medium sm:text-base">
                    <span className="inline-flex items-center gap-2"><CalendarDays className="h-4 w-4 shrink-0" aria-hidden="true" />{eventDayLabel(slide.event.startDate, true)}</span>
                    {place && <span className="inline-flex items-center gap-2"><MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />{place}</span>}
                  </p>
                )}
                {to && (
                  <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 md:mt-7">
                    <Link
                      to={to}
                      tabIndex={i === index ? 0 : -1}
                      onClick={slide.bannerId ? () => trackBannerClick(slide.bannerId!) : undefined}
                      // The whole slide is the target; the button shows where to tap.
                      className="inline-flex h-12 items-center rounded-xl bg-on-brand px-6 font-semibold text-brand-navy transition-transform duration-fast ease-standard after:absolute after:inset-0 hover:scale-[1.03] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-brand motion-reduce:transform-none md:after:-right-full"
                    >
                      {slide.event ? (slide.event.price === "Sold out" ? "See the event" : slide.event.price ? "Book now" : "See the event") : "Browse all events"}
                      {slide.event && <span className="sr-only">: {slide.event.title}</span>}
                    </Link>
                    {slide.event?.price && <span className="font-semibold sm:text-lg">{slide.event.price}</span>}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {count > 1 && (
        <>
          <button type="button" aria-label="Previous banner" onClick={() => go(index - 1)} className={cn(arrow, "left-1 lg:left-2")}>
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </button>
          <button type="button" aria-label="Next banner" onClick={() => go(index + 1)} className={cn(arrow, "right-1 lg:right-2")}>
            <ChevronRight className="h-5 w-5" aria-hidden="true" />
          </button>

          <div className="mt-3 flex items-center justify-center gap-2">
            <ul className="flex items-center gap-1" aria-label="Choose a banner">
              {slides.map((slide, i) => (
                <li key={slide.id}>
                  <button
                    type="button"
                    aria-label={`Show banner ${i + 1} of ${count}`}
                    aria-current={i === index}
                    onClick={() => go(i)}
                    className="flex h-6 w-6 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    <span className={cn("block h-2 rounded-full transition-all", i === index ? "w-5 bg-primary" : "w-2 bg-foreground/30")} />
                  </button>
                </li>
              ))}
            </ul>
            {!reduceMotion && intervalMs > 0 && (
              <button
                type="button"
                aria-label={userPaused ? "Play banner slideshow" : "Pause banner slideshow"}
                aria-pressed={userPaused}
                onClick={() => setUserPaused((p) => !p)}
                className="flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
              >
                {userPaused ? <Play className="h-3.5 w-3.5" aria-hidden="true" /> : <Pause className="h-3.5 w-3.5" aria-hidden="true" />}
              </button>
            )}
          </div>
          {/* Announce slide changes only when the visitor moves them; an autoplaying region must stay quiet. */}
          <p className="sr-only" aria-live={autoplay ? "off" : "polite"}>
            Banner {index + 1} of {count}: {slides[index]?.alt}
          </p>
        </>
      )}
    </section>
  );
}
