import { useEffect, useRef } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { useEvent, useEventModules } from "@/hooks/useEvents";
import { hasOrganizerPermission } from "@/lib/permissions";
import { cn } from "@/lib/utils";

const PARTICIPANT_MODULES = ["PARTICIPANTS", "SPEAKERS", "SPONSORS", "PARTNERS", "VENDORS"] as const;

/**
 * The one tab bar for an event that has an exhibition. Its screens live in two places (the event's own
 * pages and the exhibition workspace), so both shells render this same bar: same tabs, same order, same
 * look, whichever screen you are on. Each tab has one job:
 *   Overview            the event's status, sales, sharing, and pause / cancel / archive
 *   Details             name, dates, venue, cover image, refund policy, terms, add-ons
 *   Modules & settings  which parts of the event are switched on, and who can see it
 */
export default function LinkedEventTabs({ eventId, exhibitionId }: { eventId: string; exhibitionId: string }) {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const navRef = useRef<HTMLElement>(null);
  const { data: event } = useEvent(eventId);
  const { data: modules = [] } = useEventModules(eventId);
  const enabled = new Set(modules.filter((module) => module.enabled).map((module) => module.moduleType));
  const roles = user?.roles;
  const base = `/organizer/exhibitions/${exhibitionId}`;
  const hub = `/organizer/events/${eventId}`;

  // On phones the tab strip scrolls sideways; keep the current section visible.
  useEffect(() => {
    const nav = navRef.current;
    const active = nav?.querySelector<HTMLElement>("[aria-current=page]");
    if (!nav || !active) return;
    nav.scrollLeft = Math.max(0, active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2);
  }, [pathname]);

  const items: Array<{ label: string; to: string; end?: boolean; show: boolean }> = [
    { label: "Overview", to: hub, end: true, show: true },
    { label: "Details", to: `${base}/details`, show: true },
    { label: "Content", to: `${base}/content`, show: true },
    { label: "Applications", to: `${base}/applications`, show: hasOrganizerPermission(roles, "exhibitionExhibitor:view") },
    { label: "Floor plan", to: `${base}/floor-plan`, show: hasOrganizerPermission(roles, "stall:manage") },
    { label: "Exhibitors", to: `${base}/exhibitors`, show: hasOrganizerPermission(roles, "exhibitionExhibitor:view") },
    {
      label: "Participants",
      to: `${hub}/participants`,
      show: hasOrganizerPermission(roles, "event:update") && PARTICIPANT_MODULES.some((module) => enabled.has(module as (typeof modules)[number]["moduleType"])),
    },
    { label: "Tickets", to: `${base}/tickets`, show: hasOrganizerPermission(roles, "ticketType:manage") },
    { label: "Attendees", to: `${base}/attendees`, show: hasOrganizerPermission(roles, "booking:view") },
    { label: "Venue spaces", to: `${hub}/venue`, show: Boolean(event?.venueId) },
    { label: "Modules & settings", to: `${hub}/edit`, show: true },
  ].filter((item) => item.show);

  return (
    <nav ref={navRef} aria-label="Event workspace sections" className="border-b border-border overflow-x-auto">
      <ul className="flex min-w-max gap-1 px-0.5 pb-px">
        {items.map((item) => (
          <li key={item.to}>
            <NavLink
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  "-mb-px inline-flex min-h-11 items-center whitespace-nowrap border-b-2 px-3 py-2 text-sm transition-colors md:min-h-0",
                  isActive ? "border-primary font-medium text-primary" : "border-transparent text-muted-foreground hover:border-border hover:text-foreground",
                )
              }
            >
              {item.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
