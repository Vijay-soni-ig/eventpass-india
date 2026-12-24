import { useEffect, useRef } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { cn } from "@/lib/utils";
import LinkedEventTabs from "@/components/organizer/events/LinkedEventTabs";

export type EventWorkspaceSection = "overview" | "details" | "content" | "applications" | "floor-plan" | "stalls" | "exhibitors" | "participants" | "tickets" | "attendees";

interface EventWorkspaceNavProps {
  exhibitionId: string;
  /** The exhibition's event, when it has one: then the shared event tab bar is shown instead. */
  eventId?: string | null;
  canViewApplications: boolean;
  canManageStalls: boolean;
  canManageTickets: boolean;
  canViewBookings: boolean;
  canManageParticipants: boolean;
}

/**
 * Contextual, route-driven nav for one exhibition. Deliberately a
 * horizontally-scrolling pill row rather than a second sidebar —
 * DashboardSidebar's sibling MobileNavigation is a fixed singleton, so a
 * second full sidebar would visually collide with it (see UI-01C audit).
 * Visibility mirrors the same permissions the equivalent global organizer
 * nav items already use (Stalls -> stall:manage, Tickets -> ticketType:manage,
 * Visitors -> booking:view) so a role sees the same sections here it would
 * expect from the rest of the app.
 */
export function EventWorkspaceNav({
  exhibitionId,
  eventId,
  canViewApplications,
  canManageStalls,
  canManageTickets,
  canViewBookings,
  canManageParticipants,
}: EventWorkspaceNavProps) {
  const navRef = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  // On phones the tab strip scrolls sideways; keep the current section visible.
  useEffect(() => {
    const nav = navRef.current;
    const active = nav?.querySelector<HTMLElement>("[aria-current=page]");
    if (!nav || !active) return;
    nav.scrollLeft = Math.max(0, active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2);
  }, [pathname]);
  if (eventId) return <LinkedEventTabs eventId={eventId} exhibitionId={exhibitionId} />;
  const base = `/organizer/exhibitions/${exhibitionId}`;
  const items: { label: string; path: string; show: boolean }[] = [
    { label: "Overview", path: `${base}/overview`, show: true },
    { label: "Details", path: `${base}/details`, show: true },
    { label: "Content", path: `${base}/content`, show: true },
    { label: "Applications", path: `${base}/applications`, show: canViewApplications },
    { label: "Floor plan", path: `${base}/floor-plan`, show: canManageStalls },
    { label: "Stall list", path: `${base}/stalls`, show: canManageStalls },
    { label: "Exhibitors", path: `${base}/exhibitors`, show: canViewApplications },
    { label: "Participants", path: `${base}/participants`, show: canManageParticipants },
    { label: "Tickets", path: `${base}/tickets`, show: canManageTickets },
    { label: "Attendees", path: `${base}/attendees`, show: canViewBookings },
  ].filter((item) => item.show);

  return (
    <nav ref={navRef} aria-label="Exhibition sections" className="border-b border-border overflow-x-auto">
      <ul className="flex gap-1 min-w-max px-0.5 pb-px">
        {items.map((item) => (
          <li key={item.path}>
            <NavLink
              to={item.path}
              className={({ isActive }) =>
                cn(
                  "inline-flex min-h-11 items-center whitespace-nowrap px-3 py-2 text-sm md:min-h-0 border-b-2 -mb-px transition-colors",
                  isActive
                    ? "border-primary text-primary font-medium"
                    : "border-transparent text-muted-foreground hover:text-foreground hover:border-border"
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
