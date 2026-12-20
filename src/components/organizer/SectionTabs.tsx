import { NavLink } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { ORGANIZER_NAV_GROUPS } from "@/lib/organizerNav";
import { hasOrganizerPermission, type Permission } from "@/lib/permissions";

/** Which permission opens each page, the same ones the sidebar uses. */
const PAGE_PERMISSION: Record<string, Permission> = {
  "/organizer/visitors": "booking:view",
  "/organizer/registrations": "registration:view",
  "/organizer/tickets": "ticketType:manage",
  "/organizer/marketing": "whatsappCampaign:view",
  "/organizer/promotions": "event:update",
};

/**
 * Tabs at the top of the pages that share one menu item (Attendees, Promote). Shows only the pages the person may
 * open, and nothing when only one is left.
 */
export function SectionTabs({ group }: { group: "attendees" | "promote" }) {
  const { user } = useAuth();
  const config = ORGANIZER_NAV_GROUPS.find((g) => g.id === group);
  if (!config) return null;
  const tabs = config.members.filter((m) => {
    const permission = PAGE_PERMISSION[m.path];
    return !permission || hasOrganizerPermission(user?.roles, permission);
  });
  if (tabs.length < 2) return null;
  return (
    <nav aria-label={`${config.label} pages`} className="flex gap-1 overflow-x-auto border-b">
      {tabs.map((tab) => (
        <NavLink
          key={tab.path}
          to={tab.path}
          className={({ isActive }) =>
            `whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition-colors ${isActive ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`
          }
        >
          {tab.label}
        </NavLink>
      ))}
    </nav>
  );
}
