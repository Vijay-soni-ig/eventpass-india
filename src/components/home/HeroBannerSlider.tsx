import { useCallback, useEffect, useRef, useState } from "react";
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
  /** Used when there is no event to open (the plain brand picture). */
  href?: string;
}

interface HeroBannerSliderProps {
  slides: HeroSlide[];
  /** Milliseconds each slide stays; 0 turns autoplay off. */
  intervalMs?: number;
}

const SWIPE_PX = 40;

/** True when the visitor asked their system for less motion; the slider then never moves by itself. */
function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * The homepage's top banner: pictures only (no search box, no overlaid text). Each picture opens the event it
 * promotes. It advances by itself, pauses on hover, focus or when the visitor pauses it, never moves for people who
 * prefer reduced motion, and works with arrows, dots and a swipe.
 */
export function HeroBannerSlider({ slides, intervalMs = 6000 }: HeroBannerSliderProps) {
  const [index, setIndex] = useState(0);
  const [hovering, setHovering] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const [reduceMotion] = useState(prefersReducedMotion);
  const touchStart = useRef<number | null>(null);
  const count = slides.length;

  // A slide set that shrinks must not leave the index pointing past its end.
  useEffect(() => {
    if (index >= count) setIndex(0);
  }, [count, index]);

  const go = useCallback((to: number) => setIndex(((to % count) + count) % count), [count]);

  const autoplay = count > 1 && intervalMs > 0 && !reduceMotion && !userPaused && !hovering && !focusWithin;
  useEffect(() => {
    if (!autoplay) return;
    const timer = window.setTimeout(() => setIndex((i) => (i + 1) % count), intervalMs);
    return () => window.clearTimeout(timer);
  }, [autoplay, index, count, intervalMs]);

  if (count === 0) return null;

  return (
    <section
      aria-roledescription="carousel"
      aria-label="Featured events"
      className="relative overflow-hidden bg-muted"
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
      onTouchStart={(e) => {
        touchStart.current = e.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(e) => {
        const start = touchStart.current;
        touchStart.current = null;
        const end = e.changedTouches[0]?.clientX;
        if (start === null || end === undefined || count < 2) return;
        if (end - start > SWIPE_PX) go(index - 1);
        else if (start - end > SWIPE_PX) go(index + 1);
      }}
    >
      <div className="flex transition-transform duration-slow ease-standard motion-reduce:transition-none" style={{ transform: `translateX(-${index * 100}%)` }}>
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
            />
          );
          return (
            <div
              key={slide.id}
              role="group"
              aria-roledescription="slide"
              aria-label={`${i + 1} of ${count}`}
              aria-hidden={i !== index}
              className="aspect-[16/9] w-full shrink-0 sm:aspect-[16/6]"
            >
              {to ? (
                <Link to={to} tabIndex={i === index ? 0 : -1} className="block h-full w-full focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-primary">
                  {picture}
                </Link>
              ) : (
                picture
              )}
            </div>
          );
        })}
      </div>

      {count > 1 && (
        <>
          <button
            type="button"
            aria-label="Previous banner"
            onClick={() => go(index - 1)}
            className="absolute left-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-background/80 text-foreground shadow backdrop-blur transition-colors hover:bg-background focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
          >
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Next banner"
            onClick={() => go(index + 1)}
            className="absolute right-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-background/80 text-foreground shadow backdrop-blur transition-colors hover:bg-background focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
          >
            <ChevronRight className="h-5 w-5" aria-hidden="true" />
          </button>

          <div className="absolute inset-x-0 bottom-3 flex items-center justify-center gap-2">
            <ul className="flex items-center gap-1 rounded-full bg-background/70 px-2 py-1 backdrop-blur" aria-label="Choose a banner">
              {slides.map((slide, i) => (
                <li key={slide.id}>
                  <button
                    type="button"
                    aria-label={`Show banner ${i + 1} of ${count}`}
                    aria-current={i === index}
                    onClick={() => go(i)}
                    className="flex h-6 w-6 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    <span className={cn("block h-2 rounded-full transition-all", i === index ? "w-5 bg-primary" : "w-2 bg-foreground/40")} />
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
                className="flex h-8 w-8 items-center justify-center rounded-full bg-background/70 text-foreground backdrop-blur transition-colors hover:bg-background focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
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
