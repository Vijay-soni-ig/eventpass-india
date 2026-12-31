import { PlanLimitWindow } from "@/components/organizer/plan/PlanLimitWindow";
import { inApp } from "@/lib/nativeApp";
import {
  LayoutDashboard,
  Calendar,
  Building2,
  Store,
  Users,
  Ticket,
  QrCode,
  Target,
  CreditCard,
  Banknote,
  WalletCards,
  BarChart3,
  UsersRound,
  UserRoundCheck,
  Settings,
  Globe2,
  Images,
  Megaphone,
  Star,
  LifeBuoy,
  Menu,
} from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { DashboardLayout as Shell } from "@/components/dashboard/DashboardLayout";
import type { NavItem } from "@/components/dashboard/DashboardSidebar";
import { MENU_PATH } from "@/components/dashboard/MobileNavigation";
import { useAuth } from "@/hooks/useAuth";
import { useEvents } from "@/hooks/useEvents";
import { filterNavForEventKinds, mergeNavGroups } from "@/lib/organizerNav";
import { filterNavByPermission, hasOrganizerPermission, type Permission } from "@/lib/permissions";

const HOME_PATH = "/organizer";

export const organizerNavItems: NavItem[] = [
  { label: "Dashboard", icon: LayoutDashboard, path: "/organizer" },
  { label: "Events", icon: Calendar, path: "/organizer/events", permission: "event:view", alsoActivePrefixes: ["/organizer/exhibitions"], section: "Event setup" },
  { label: "Venues", icon: Building2, path: "/organizer/venues", permission: "venue:view", section: "Event setup" },
  { label: "Exhibitors", icon: Building2, path: "/organizer/exhibitors", permission: "exhibitionExhibitor:view", section: "Event setup" },
  { label: "Stalls", icon: Store, path: "/organizer/stalls", permission: "stall:manage", section: "Event setup" },
  { label: "Visitors", icon: Users, path: "/organizer/visitors", permission: "booking:view", section: "Audience" },
  { label: "Registrations", icon: UserRoundCheck, path: "/organizer/registrations", permission: "registration:view", section: "Audience" },
  { label: "Tickets", icon: Ticket, path: "/organizer/tickets", permission: "ticketType:manage", section: "Audience" },
  { label: "Counter", icon: Banknote, path: "/organizer/counter", permission: "ticket:sell", section: "Audience" },
  { label: "Check-in", icon: QrCode, path: "/organizer/checkin", permission: "scanner:use", section: "Audience" },
  { label: "Leads", icon: Target, path: "/organizer/leads", permission: "lead:view", section: "Audience" },
  { label: "Marketing", icon: Megaphone, path: "/organizer/marketing", permission: "whatsappCampaign:view", section: "Promote" },
  { label: "Feature your event", icon: Star, path: "/organizer/promotions", permission: "event:update", section: "Promote" },
  { label: "Payments", icon: CreditCard, path: "/organizer/payments", permission: "payment:view", section: "Business" },
  { label: "Event analytics", icon: BarChart3, path: "/organizer/event-analytics", permission: "event:view", alsoActivePrefixes: ["/organizer/ask"], section: "Business" },
  { label: "Team", icon: UsersRound, path: "/organizer/team", permission: "organizerMember:view", section: "Workspace" },
  { label: "Public profile", icon: Globe2, path: "/organizer/profile", permission: "organizerProfile:manage", section: "Workspace" },
  { label: "Gallery", icon: Images, path: "/organizer/gallery", permission: "organizerGallery:manage", section: "Workspace" },
  { label: "Plan & billing", icon: WalletCards, path: "/organizer/plan", section: "Workspace" },
  { label: "Support", icon: LifeBuoy, path: "/organizer/support", permission: "dashboard:view", section: "Workspace" },
  { label: "Settings", icon: Settings, path: "/organizer/settings", section: "Workspace" },
];

// Phone bottom bar: the everyday destinations; "More" opens the menu with every section.
// Exhibitors is swapped for Tickets when the organizer runs no exhibition.
const allMobileNavItems: NavItem[] = [
  { label: "Home", icon: LayoutDashboard, path: "/organizer" },
  { label: "Events", icon: Calendar, path: "/organizer/events", permission: "event:view" },
  { label: "Check-in", icon: QrCode, path: "/organizer/checkin", permission: "scanner:use" },
  { label: "Exhibitors", icon: Building2, path: "/organizer/exhibitors", permission: "exhibitionExhibitor:view" },
  { label: "Tickets", icon: Ticket, path: "/organizer/tickets", permission: "ticketType:manage" },
  { label: "More", icon: Menu, path: MENU_PATH },
];

/** Pages a menu item doesn't open directly, with what they need. */
const CREATE_PAGES: Record<string, Permission> = { "/organizer/events/new": "event:create", "/organizer/exhibitions/new": "exhibition:create" };

export function DashboardLayout() {
  const { user } = useAuth();
  const workspaceName = user?.roles?.organizer[0]?.name || user?.fullName || "Organizer";
  const hasPermission = (permission: Parameters<typeof hasOrganizerPermission>[1]) =>
    hasOrganizerPermission(user?.roles, permission);
  const { pathname } = useLocation();
  // Stalls and Exhibitors only matter to an organizer who runs an exhibition.
  const exhibitions = useEvents({ eventType: "EXHIBITION", archived: false, page: 1, limit: 1 }, hasPermission("event:view"));
  const hasExhibition = exhibitions.data ? exhibitions.data.total > 0 : undefined;
  const navItems = mergeNavGroups(
    filterNavForEventKinds(filterNavByPermission(organizerNavItems, hasPermission), hasExhibition, pathname),
    { attendees: Users, promote: Megaphone },
  );
  const permitted = filterNavByPermission(allMobileNavItems, hasPermission);
  const thirdChoice = hasExhibition !== false && permitted.some((item) => item.label === "Exhibitors") ? "Tickets" : "Exhibitors";
  const mobileNavItems = permitted.filter((item) => item.label !== thirdChoice);

  // By the same rule that shows or hides the page in the menu, so an old link ends in a clear answer.
  const needed = CREATE_PAGES[pathname] ?? organizerNavItems.find((item) => item.path === pathname)?.permission;
  const blocked = needed && !hasPermission(needed)
    ? <ErrorState centered title="You don't have access to this page" description="Ask an owner or admin of your team to give you access." action={<Button asChild size="sm"><Link to={HOME_PATH}>Go to the dashboard</Link></Button>} />
    : undefined;

  return (<>
    <Shell
      blocked={blocked}
      navItems={navItems}
      mobileNavItems={mobileNavItems}
      homePath={HOME_PATH}
      brandLabel="ExhibitTix Organizer"
      workspaceName={workspaceName}
      profilePath="/organizer/profile"
      settingsPath="/organizer/settings"
    />
    {/* Plans can't be bought in the phone app, so it keeps the plain message. */}
    {!inApp && <PlanLimitWindow />}
  </>);
}
