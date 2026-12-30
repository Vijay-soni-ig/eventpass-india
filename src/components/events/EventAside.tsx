import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

/** How far the booking card reaches up over the cover, in px (-mt-60). */
const OVER_COVER = 240;
const GAP = 24;
/** Where the card stays while the page scrolls (top-48). */
const STAYS_AT = 192;

/**
 * The right side of the event page on wide screens. The booking card reaches up over the cover, so the price is on the
 * first screen, and then stays in view; the rest starts level with the page and disappears behind it.
 */
export function EventAside({ booking, children }: { booking: ReactNode; children: ReactNode }) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  const has = Boolean(booking);
  const topRef = useRef<HTMLDivElement>(null);
  /** The rest is passing behind the card, so what is above and around the card has to be covered. */
  const [passing, setPassing] = useState(false);
  useEffect(() => {
    const top = topRef.current;
    if (!top) return;
    const observer = new IntersectionObserver(([entry]) => setPassing(!entry.isIntersecting && entry.boundingClientRect.top < STAYS_AT), { rootMargin: `-${STAYS_AT}px 0px 0px 0px` });
    observer.observe(top);
    return () => observer.disconnect();
  }, [has]);
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const measure = () => setHeight(card.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(card);
    return () => observer.disconnect();
  }, [has]);
  if (!has) return <aside className="min-w-0 space-y-6">{children}</aside>;
  return (
    <aside className="min-w-0">
      <div ref={topRef} aria-hidden="true" />
      {/* As tall as its reach over the cover, however tall the card is: the sections below make room for the rest of it.
          Where the card is shorter, what is behind can still be pressed. */}
      <div className={`pointer-events-none sticky top-48 -mt-60 h-60 short:static ${passing ? "z-20" : "z-40"}`}>
        {passing && <div aria-hidden="true" className="absolute -inset-x-1 -top-48 bg-background short:hidden" style={{ height: STAYS_AT + height }} />}
        <div ref={cardRef} className="pointer-events-auto relative">{booking}</div>
      </div>
      <div className="space-y-6" style={{ paddingTop: Math.max(0, height - OVER_COVER + GAP) }}>{children}</div>
    </aside>
  );
}
