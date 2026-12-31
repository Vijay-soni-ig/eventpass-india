import { useCallback, useEffect, useRef, useState } from "react";
import { trackBannerClick } from "@/lib/bannerClicks";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { cn, resolveAssetUrl } from "@/lib/utils";
import { getPublicEventPath } from "@/lib/publicUrls";

export interface HeroSlide {
  id: string;
  imageUrl: string;
  /** What the picture shows, for people who cannot see it. Also the link's accessible name. */
  alt: string;
  eventId?: string;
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

/**
 * The homepage banner: pictures only (no search box, no overlaid text). The current picture sits centred with the
 * next and previous ones peeking in at the sides, so it is clear there is more to see. Each picture opens the event it
 * promotes. It advances by itself, pauses on hover, focus or when the visitor pauses it, never moves for people who
 * prefer reduced motion, and works with arrows, dots, a swipe and the keyboard.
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
        className={cn(
          "flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-smooth [scrollbar-width:none] sm:gap-4 [&::-webkit-scrollbar]:hidden motion-reduce:scroll-auto",
          // The side space is for the neighbours peeking in; a single picture lines up with the page instead.
          count > 1 ? "px-[6%] sm:px-[10%] lg:px-[14%]" : "container mx-auto px-4",
        )}
      >
        {slides.map((slide, i) => {
          const to = slide.eventId ? getPublicEventPath(slide.eventId) : slide.href;
          const picture = (
            <img
              src={resolveAssetUrl(slide.imageUrl)}
              alt={slide.alt}
              className="h-full w-full object-cover"
              // Only the first picture is needed to paint the page; the rest load as the visitor gets to them.
              loading={i === 0 ? "eager" : "lazy"}
              // React 18 only passes this attribute through in lower case.
              {...(i === 0 ? ({ fetchpriority: "high" } as Record<string, string>) : {})}
              decoding="async"
              draggable={false}
            />
          );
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
              className={cn(
                "relative aspect-[16/9] w-full shrink-0 snap-center overflow-hidden rounded-2xl bg-muted shadow-md transition-opacity duration-base ease-standard motion-reduce:transition-none sm:aspect-[16/6]",
                // The neighbours are dimmed so the current picture leads.
                i === index ? "opacity-100" : "opacity-60",
              )}
            >
              {to ? (
                <Link to={to} tabIndex={i === index ? 0 : -1} onClick={slide.bannerId ? () => trackBannerClick(slide.bannerId!) : undefined} className="block h-full w-full focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-primary">
                  {picture}
                </Link>
              ) : (
                picture
              )}
              {slide.sponsored && (
                <span data-sponsored-label className="pointer-events-none absolute left-2 top-2 rounded-md bg-foreground/70 px-2 py-0.5 text-xs font-medium text-background">
                  Sponsored
                </span>
              )}
            </div>
          );
        })}
      </div>

      {count > 1 && (
        <>
          <button type="button" aria-label="Previous banner" onClick={() => go(index - 1)} className={cn(arrow, "left-3 lg:left-6")}>
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </button>
          <button type="button" aria-label="Next banner" onClick={() => go(index + 1)} className={cn(arrow, "right-3 lg:right-6")}>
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
