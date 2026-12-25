import { CalendarClock, CalendarDays, Settings, Ticket, Users, Building2, LayoutGrid, FileText, Store, MapPin, MessageSquare } from "lucide-react";
import { NavLink } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { useEvent, useEventModules } from "@/hooks/useEvents";
import { hasOrganizerPermission } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import LinkedEventTabs from "@/components/organizer/events/LinkedEventTabs";

interface UniversalEventWorkspaceNavProps {
  eventId: string;
}

const PARTICIPANT_MODULES = ["PARTICIPANTS", "SPEAKERS", "SPONSORS", "PARTNERS", "VENDORS"] as const;

export default function UniversalEventWorkspaceNav({ eventId }: UniversalEventWorkspaceNavProps) {
  const { user } = useAuth();
  const { data: event } = useEvent(eventId);
  const { data: modules = [] } = useEventModules(eventId);

  const enabled = new Set(modules.filter((module) => module.enabled).map((module) => module.moduleType));
  const canManageTickets = hasOrganizerPermission(user?.roles, "ticketType:manage");
  const canManageParticipants = hasOrganizerPermission(user?.roles, "event:update");
  const canManageEventExhibitors = hasOrganizerPermission(user?.roles, "eventExhibitor:manage");
  const canViewApplications = hasOrganizerPermission(user?.roles, "exhibitionExhibitor:view");
  const canManageStalls = hasOrganizerPermission(user?.roles, "stall:manage");
  const canManageExhibition = hasOrganizerPermission(user?.roles, "exhibition:update");
  // One hub per event (UX review P1 #7): when the Exhibition module is on, its sections show up
  // here as tabs. They still render in the exhibition screens, which link back to this hub.
  const exhibitionBase = event?.exhibition && enabled.has("EXHIBITION") ? `/organizer/exhibitions/${event.exhibition.id}` : null;

  if (event?.exhibition) return <LinkedEventTabs eventId={eventId} exhibitionId={event.exhibition.id} />;

  const items = [
    { label: "Overview", to: `/organizer/events/${eventId}`, icon: CalendarDays, show: true },
    { label: "Event settings", to: `/organizer/events/${eventId}/edit`, icon: Settings, show: true },
    { label: "Applications", to: `${exhibitionBase}/applications`, icon: Building2, show: Boolean(exhibitionBase) && canViewApplications },
    { label: "Floor plan", to: `${exhibitionBase}/floor-plan`, icon: LayoutGrid, show: Boolean(exhibitionBase) && canManageStalls },
    { label: "Exhibitors", to: `${exhibitionBase}/exhibitors`, icon: Store, show: Boolean(exhibitionBase) && canManageExhibition },
    { label: "Public page", to: `${exhibitionBase}/content`, icon: FileText, show: Boolean(exhibitionBase) && canManageExhibition },
    {
      label: "Exhibitor applications",
      to: `/organizer/events/${eventId}/exhibitor-applications`,
      icon: Building2,
      show: canManageEventExhibitors && enabled.has("EXHIBITORS") && !event?.exhibition,
    },
    {
      label: "Participants",
      to: `/organizer/events/${eventId}/participants`,
      icon: Users,
      show: canManageParticipants && PARTICIPANT_MODULES.some((module) => enabled.has(module as typeof modules[number]["moduleType"])),
    },
    // Sessions with times, rooms and speakers. Shown even while Sessions is off: the page offers to turn it on.
    { label: "Schedule", to: `/organizer/events/${eventId}/schedule`, icon: CalendarClock, show: hasOrganizerPermission(user?.roles, "event:view") },
    { label: "Venue spaces", to: `/organizer/events/${eventId}/venue`, icon: MapPin, show: Boolean(event?.venueId) },
    {
      label: "Tickets",
      to: `/organizer/events/${eventId}/tickets`,
      icon: Ticket,
      show: canManageTickets && enabled.has("TICKETING"),
    },
    // What attendees said afterwards: for any event people can come to with a ticket or a registration.
    { label: "Feedback", to: `/organizer/events/${eventId}/feedback`, icon: MessageSquare, show: enabled.has("TICKETING") || enabled.has("REGISTRATION") },
  ].filter((item) => item.show);

  return (
    <nav aria-label="Event workspace sections" className="border-b border-border overflow-x-auto">
      <ul className="flex min-w-max gap-1 px-0.5">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <li key={item.to}>
              <NavLink
                to={item.to}
                end={item.label === "Overview"}
                className={({ isActive }) =>
                  cn(
                    "inline-flex items-center gap-2 whitespace-nowrap border-b-2 -mb-px px-3 py-2 text-sm transition-colors",
                    isActive
                      ? "border-primary text-primary font-medium"
                      : "border-transparent text-muted-foreground hover:border-border hover:text-foreground",
                  )
                }
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {item.label}
              </NavLink>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
