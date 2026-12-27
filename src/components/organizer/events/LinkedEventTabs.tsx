import { useEffect, useRef } from "react";
import { ExternalLink } from "lucide-react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { useEvent, useEventModules } from "@/hooks/useEvents";
import { hasOrganizerPermission } from "@/lib/permissions";
import { cn } from "@/lib/utils";

const PARTICIPANT_MODULES = ["PARTICIPANTS", "SPEAKERS", "SPONSORS", "PARTNERS", "VENDORS"] as const;

/**
 * The one tab bar for an event that has an exhibition. Its screens live in two places (the event's own
 * pages and the exhibition workspace), so both shells render this same bar, whichever screen you are on.
 * A tab is one job of the organiser; a tab with two screens shows them as a second row:
 *   Overview     the event's status, sales, sharing, pause / cancel / archive
 *   Event page   what visitors read: details and page content
 *   Stalls       the floor plan, the stall list and booking add-ons
 *   Exhibitors   applications to review, and every exhibitor
 *   Tickets      ticket types, prices and promo codes
 *   Attendees    who is coming
 *   Schedule     sessions with times, rooms and speakers (offers to turn Sessions on)
 *   People       speakers, sponsors, partners, vendors and staff (only when switched on)
 *   Settings     modules, visibility, times, fees, search listing, venue spaces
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
  const can = (permission: Parameters<typeof hasOrganizerPermission>[1]) => hasOrganizerPermission(roles, permission);

  const tabs: Array<{ label: string; children: Array<{ label: string; to: string; show: boolean }> }> = [
    { label: "Overview", children: [{ label: "Overview", to: hub, show: true }] },
    { label: "Event page", children: [
      { label: "Details", to: `${base}/details`, show: true },
      { label: "Page content", to: `${base}/content`, show: true },
    ] },
    { label: "Stalls", children: [
      { label: "Floor plan", to: `${base}/floor-plan`, show: can("stall:manage") },
      { label: "Stall list", to: `${base}/stalls`, show: can("stall:manage") },
    ] },
    { label: "Exhibitors", children: [
      { label: "Applications", to: `${base}/applications`, show: can("exhibitionExhibitor:view") },
      { label: "All exhibitors", to: `${base}/exhibitors`, show: can("exhibitionExhibitor:view") },
    ] },
    { label: "Tickets", children: [{ label: "Tickets", to: `${base}/tickets`, show: can("ticketType:manage") }] },
    { label: "Attendees", children: [
      { label: "Attendees", to: `${base}/attendees`, show: can("booking:view") },
      { label: "Feedback", to: `${hub}/feedback`, show: can("event:view") },
    ] },
    { label: "Schedule", children: [{ label: "Schedule", to: `${hub}/schedule`, show: can("event:view") }] },
    { label: "People", children: [{
      label: "People",
      to: `${hub}/participants`,
      show: can("event:update") && PARTICIPANT_MODULES.some((module) => enabled.has(module as (typeof modules)[number]["moduleType"])),
    }] },
    { label: "Settings", children: [
      { label: "Features & settings", to: `${hub}/edit`, show: true },
      { label: "Venue spaces", to: `${hub}/venue`, show: Boolean(event?.venueId) },
    ] },
  ];

  // The exhibition's own participants address is another way into People.
  const current = pathname === `${base}/participants` ? `${hub}/participants` : pathname;
  const visible = tabs
    .map((tab) => ({ ...tab, children: tab.children.filter((child) => child.show) }))
    .filter((tab) => tab.children.length > 0);
  const activeTab = visible.find((tab) => tab.children.some((child) => child.to === current));

  // On phones the tab strip scrolls sideways; keep the current section visible.
  useEffect(() => {
    const nav = navRef.current;
    const active = nav?.querySelector<HTMLElement>("[data-active=true]");
    if (!nav || !active) return;
    nav.scrollLeft = Math.max(0, active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2);
  }, [pathname, visible.length]);

  return (
    <div className="space-y-3">
      <nav ref={navRef} aria-label="Event workspace sections" className="border-b border-border overflow-x-auto">
        <ul className="flex min-w-max gap-1 px-0.5 pb-px">
          {visible.map((tab) => {
            const isActive = tab === activeTab;
            return (
              <li key={tab.label}>
                <Link
                  to={tab.children[0].to}
                  data-active={isActive}
                  aria-current={isActive ? (tab.children.length > 1 ? "true" : "page") : undefined}
                  className={cn(
                    "-mb-px inline-flex min-h-11 items-center whitespace-nowrap border-b-2 px-3 py-2 text-sm transition-colors md:min-h-0",
                    isActive ? "border-primary font-medium text-primary" : "border-transparent text-muted-foreground hover:border-border hover:text-foreground",
                  )}
                >
                  {tab.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      {activeTab && activeTab.children.length > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
            <nav aria-label={`${activeTab.label} views`}>
              <ul className="flex flex-wrap gap-2">
                {activeTab.children.map((child) => (
                  <li key={child.to}>
                    <NavLink
                      to={child.to}
                      end
                      className={({ isActive }) =>
                        cn(
                          "inline-flex min-h-11 items-center rounded-full border px-4 py-1.5 text-sm transition-colors md:min-h-0",
                          isActive ? "border-primary bg-primary/10 font-medium text-primary dark:text-info-ink" : "border-border text-muted-foreground hover:text-foreground",
                        )
                      }
                    >
                      {child.label}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </nav>
          {activeTab.label === "Event page" && event && (
            event.status === "PUBLISHED" && event.visibility === "public"
              ? <a href={`/event/${eventId}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-primary hover:underline md:min-h-0">View public page <ExternalLink className="h-4 w-4" aria-hidden="true" /></a>
              : <p className="text-sm text-muted-foreground">Visitors see this page once the event is published.</p>
          )}
        </div>
      )}
    </div>
  );
}
