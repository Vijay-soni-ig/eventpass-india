import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export interface EventSection { id: string; label: string }

/** What stays at the top of the screen; on a very short screen the header and these tabs scroll away with the page. */
const stuckHeight = (element: HTMLElement | null) => (element && getComputedStyle(element).position === "sticky" ? element.offsetHeight : 0);

/** Height of the site's sticky header, kept up to date as it changes (scrolled, wrapped, resized). */
function useStickyHeaderHeight() {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const header = document.querySelector<HTMLElement>("header.sticky");
    if (!header) return;
    const update = () => setHeight(stuckHeight(header));
    update();
    window.addEventListener("resize", update);
    if (typeof ResizeObserver === "undefined") return () => window.removeEventListener("resize", update);
    const observer = new ResizeObserver(update);
    observer.observe(header);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);
  return height;
}

const prefersReducedMotion = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The event page's section tabs: they stay under the site header while the page scrolls, list only
 * the sections the page shows, and mark the one being read. Each tab is an ordinary #link.
 */
export function EventSectionNav({ sections, beside = false }: { sections: EventSection[]; /** The booking card stands at the right on wide screens, so the tabs keep to the left of it. */ beside?: boolean }) {
  const headerHeight = useStickyHeaderHeight();
  const navRef = useRef<HTMLElement | null>(null);
  const [shown, setShown] = useState<EventSection[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const key = sections.map((section) => section.id).join("|");

  useEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      // A section that rendered nothing (an empty block) gets no tab.
      const present = sections.filter((section) => {
        const el = document.getElementById(section.id);
        return el !== null && el.offsetHeight > 0;
      });
      setShown((current) => current.map((s) => s.id).join("|") === present.map((s) => s.id).join("|") ? current : present);
      // The section being read is the last one whose top has passed under the tabs.
      const line = headerHeight + stuckHeight(navRef.current) + 24;
      let current: string | null = present[0]?.id ?? null;
      for (const section of present) {
        if ((document.getElementById(section.id)?.getBoundingClientRect().top ?? Infinity) <= line) current = section.id;
      }
      // At the very bottom the last section is the one being read, however short.
      if (present.length && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) current = present[present.length - 1].id;
      setActive(current);
    };
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(measure); };
    measure();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    // Sections fill in as their data loads.
    const content = new MutationObserver(schedule);
    content.observe(document.body, { childList: true, subtree: true });
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      content.disconnect();
      if (frame) window.cancelAnimationFrame(frame);
    };
    // `key` stands for `sections`, which is a new array on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, headerHeight]);

  // Keep the current tab in view on narrow screens, where the tabs scroll sideways.
  useEffect(() => {
    if (!active) return;
    // Sideways only: on a short screen the tabs scroll away with the page, which must not be pulled back to them.
    const tab = navRef.current?.querySelector<HTMLElement>(`[data-section="${active}"]`);
    const row = tab?.closest("ul");
    if (!tab || !row) return;
    const [box, view] = [tab.getBoundingClientRect(), row.getBoundingClientRect()];
    if (box.left < view.left) row.scrollLeft -= view.left - box.left;
    else if (box.right > view.right) row.scrollLeft += box.right - view.right;
  }, [active]);

  // The tabs are measured after the page paints. Until then an empty bar of the same height holds their place, so
  // the content below does not jump down when they appear (it was most of the page's layout shift on a phone).
  if (shown.length < 2) return sections.length >= 2 ? <div aria-hidden="true" className="h-[3.8125rem] border-b border-border" data-testid="event-section-nav-space" /> : null;

  const jump = (event: React.MouseEvent<HTMLAnchorElement>, id: string) => {
    const target = document.getElementById(id);
    if (!target) return;
    event.preventDefault();
    const top = target.getBoundingClientRect().top + window.scrollY - headerHeight - stuckHeight(navRef.current) - 16;
    window.scrollTo({ top, behavior: prefersReducedMotion() ? "auto" : "smooth" });
    window.history.replaceState(null, "", `#${id}`);
    // Like a plain #link, keyboard users carry on from the section they jumped to.
    if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
    setActive(id);
  };

  return (
    <nav ref={navRef} aria-label="Event sections" className="sticky z-30 short:static border-b border-border bg-card/95 backdrop-blur-md" style={{ top: headerHeight }} data-testid="event-section-nav">
      <div className="container mx-auto px-4">
        <ul className={cn("flex min-w-0 items-center overflow-x-auto sm:gap-1 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden", beside && "lg:w-2/3 lg:pr-4")}>
          {shown.map((section) => (
            <li key={section.id} className="shrink-0">
              <a
                href={`#${section.id}`}
                data-section={section.id}
                onClick={(event) => jump(event, section.id)}
                aria-current={active === section.id ? "location" : undefined}
                className={cn(
                  "flex min-h-11 items-center whitespace-nowrap rounded-full px-1.5 text-sm min-[380px]:px-2.5 sm:px-3 font-medium transition-colors",
                  active === section.id ? "bg-primary/10 text-primary" : "text-foreground/70 hover:bg-muted hover:text-foreground",
                )}
              >
                {section.label}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </nav>
  );
}
