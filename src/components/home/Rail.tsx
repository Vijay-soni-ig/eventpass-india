import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

interface RailProps {
  /** Used to name the section for screen readers (the heading id). */
  id: string;
  title: ReactNode;
  subtitle?: string;
  /** Where "See all" goes; leave out for a rail with nowhere bigger to go. */
  seeAllTo?: string;
  seeAllLabel?: string;
  /** Extra controls on the right of the heading, for example date chips. */
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}

/**
 * A titled row that scrolls sideways: cards snap into place, the next card peeks in so it is obvious there is more,
 * and on wide screens arrows page through it. Touch and trackpad scrolling work as they normally do.
 */
export function Rail({ id, title, subtitle, seeAllTo, seeAllLabel = "See all", actions, children, className }: RailProps) {
  const track = useRef<HTMLUListElement | null>(null);
  const [canBack, setCanBack] = useState(false);
  const [canForward, setCanForward] = useState(false);

  const measure = useCallback(() => {
    const box = track.current;
    if (!box) return;
    setCanBack(box.scrollLeft > 4);
    setCanForward(box.scrollLeft + box.clientWidth < box.scrollWidth - 4);
  }, []);

  useEffect(() => {
    measure();
    const box = track.current;
    if (!box || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [measure, children]);

  const page = (direction: 1 | -1) => {
    const box = track.current;
    if (!box) return;
    const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const left = direction * box.clientWidth * 0.85;
    if (typeof box.scrollBy === "function") box.scrollBy({ left, behavior: reduce ? "auto" : "smooth" });
    else box.scrollLeft += left;
  };

  const arrow =
    "absolute top-[40%] z-10 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-background text-foreground shadow-md transition-colors hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary md:flex";

  return (
    <section className={cn("container mx-auto px-4 py-5 sm:py-6", className)} aria-labelledby={`${id}-heading`}>
      {/* On a phone the extra controls get a line of their own, which scrolls sideways instead of wrapping. */}
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 sm:mb-4">
        <div className="min-w-0 flex-1">
          <h2 id={`${id}-heading`} className="font-display text-xl font-semibold sm:text-2xl">
            {title}
          </h2>
          {subtitle && <p className="mt-0.5 text-sm text-muted-foreground">{subtitle}</p>}
        </div>
        {actions && <div className="order-last -mx-4 w-[calc(100%+2rem)] overflow-x-auto px-4 [scrollbar-width:none] empty:hidden sm:order-none sm:mx-0 sm:w-auto sm:px-0 [&::-webkit-scrollbar]:hidden">{actions}</div>}
        {seeAllTo && (
            <Link to={seeAllTo} className="inline-flex shrink-0 min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline">
              {seeAllLabel}
            </Link>
        )}
      </div>

      <div className="relative">
        <ul
          ref={track}
          onScroll={measure}
          className="-mx-4 flex scroll-pl-4 snap-x snap-proximity gap-3 overflow-x-auto scroll-smooth px-4 pb-2 [scrollbar-width:none] sm:gap-4 [&::-webkit-scrollbar]:hidden motion-reduce:scroll-auto"
        >
          {children}
        </ul>
        {canBack && (
          <button type="button" aria-label={`Scroll back in ${typeof title === "string" ? title : "this list"}`} onClick={() => page(-1)} className={cn(arrow, "-left-3")}>
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
        {canForward && (
          <button type="button" aria-label={`Scroll forward in ${typeof title === "string" ? title : "this list"}`} onClick={() => page(1)} className={cn(arrow, "-right-3")}>
            <ChevronRight className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
      </div>
    </section>
  );
}
