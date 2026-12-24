import {
  LayoutDashboard,
  Building2,
  Landmark,
  Banknote,
  Calendar,
  Tags,
  Languages,
  LayoutList,
  MapPinned,
  Store,
  ShieldCheck,
  Users,
  CreditCard,
  Repeat,
  FileBarChart,
  LifeBuoy,
  ScrollText,
  Settings,
  Percent,
  Layers,
  Receipt,
  GalleryHorizontal,
  Star,
  AlertTriangle,
  Search,
  Mail,
  Newspaper,
  Megaphone,
  FileText,
  BellRing,
  MapPin,
} from "lucide-react";
import { DashboardLayout as Shell } from "@/components/dashboard/DashboardLayout";
import type { NavItem } from "@/components/dashboard/DashboardSidebar";
import { useAuth } from "@/hooks/useAuth";

const HOME_PATH = "/platform";

// "Organizations" and "Organizers" are the same entity in this schema —
// Organizer already is the tenant/organization record. Rather than invent
// a parallel fake "Organization" model with no real backing data, both
// concepts are served by one real page.
export const platformNavItems: NavItem[] = [
  { label: "Dashboard", icon: LayoutDashboard, path: "/platform" },

  { label: "Organizers", icon: Landmark, path: "/platform/organizers", section: "People" },
  { label: "Exhibitors", icon: Store, path: "/platform/exhibitors", section: "People" },
  { label: "KYC review", icon: ShieldCheck, path: "/platform/exhibitors/kyc-review", section: "People" },
  { label: "Visitors", icon: Users, path: "/platform/visitors", section: "People" },

  { label: "All events", icon: Calendar, path: "/platform/events", section: "Events & content" },
  { label: "Exhibitions", icon: Calendar, path: "/platform/exhibitions", section: "Events & content" },
  { label: "Event reviews", icon: ShieldCheck, path: "/platform/event-reviews", section: "Events & content" },
  { label: "Homepage banners", icon: GalleryHorizontal, path: "/platform/banners", section: "Events & content" },
  { label: "Featured listings", icon: Star, path: "/platform/featured", section: "Events & content" },
  { label: "Event categories", icon: Tags, path: "/platform/event-categories", section: "Events & content" },
  { label: "Event languages", icon: Languages, path: "/platform/event-languages", section: "Events & content" },
  { label: "Event formats", icon: LayoutList, path: "/platform/event-formats", section: "Events & content" },
  { label: "Cities", icon: MapPinned, path: "/platform/cities", section: "Events & content" },

  { label: "Payments", icon: CreditCard, path: "/platform/payments", section: "Money & plans" },
  { label: "Money problems", icon: AlertTriangle, path: "/platform/money", section: "Money & plans" },
  { label: "Payouts", icon: Banknote, path: "/platform/payouts", section: "Money & plans" },
  { label: "Plan purchases", icon: Receipt, path: "/platform/purchases", section: "Money & plans" },
  { label: "Subscriptions", icon: Repeat, path: "/platform/subscriptions", section: "Money & plans" },
  { label: "Plans", icon: Layers, path: "/platform/plans", section: "Money & plans" },
  { label: "Fees & pricing", icon: Percent, path: "/platform/pricing", section: "Money & plans" },
  { label: "Reports", icon: FileBarChart, path: "/platform/reports", section: "Money & plans" },

  { label: "Find anything", icon: Search, path: "/platform/lookup", section: "Support & privacy" },
  { label: "Support", icon: LifeBuoy, path: "/platform/support", section: "Support & privacy" },
  { label: "Data requests", icon: ShieldCheck, path: "/platform/data-requests", section: "Support & privacy" },

  { label: "Audit logs", icon: ScrollText, path: "/platform/audit-logs", section: "System" },
  { label: "Announcements", icon: Megaphone, path: "/platform/broadcasts", section: "System" },
  { label: "Notification log", icon: BellRing, path: "/platform/notification-log", section: "System" },
  { label: "Site pages", icon: FileText, path: "/platform/site-pages", section: "System" },
  { label: "Venues", icon: MapPin, path: "/platform/venues", section: "System" },
  { label: "Early access", icon: Mail, path: "/platform/early-access", section: "System" },
  { label: "Newsletter", icon: Newspaper, path: "/platform/newsletter", section: "System" },
  { label: "Administrators", icon: ShieldCheck, path: "/platform/admins", section: "System" },
  { label: "System settings", icon: Settings, path: "/platform/settings", section: "System" },
];

const mobileNavItems: NavItem[] = [
  { label: "Home", icon: LayoutDashboard, path: "/platform" },
  { label: "Orgs", icon: Landmark, path: "/platform/organizers" },
  { label: "Events", icon: Calendar, path: "/platform/exhibitions" },
  { label: "KYC", icon: ShieldCheck, path: "/platform/exhibitors/kyc-review" },
  { label: "Payments", icon: CreditCard, path: "/platform/payments" },
  { label: "Settings", icon: Settings, path: "/platform/settings" },
];

// Which admin area (server/src/lib/platformRoles.ts) each screen belongs to. The API is what enforces access.
export const NAV_AREA: Record<string, string> = {
  "/platform/organizers": "organizers",
  "/platform/exhibitors": "exhibitors",
  "/platform/exhibitors/kyc-review": "exhibitors",
  "/platform/visitors": "visitors",
  "/platform/events": "events",
  "/platform/exhibitions": "events",
  "/platform/event-reviews": "events",
  "/platform/venues": "events",
  "/platform/banners": "promotion",
  "/platform/featured": "promotion",
  "/platform/event-categories": "catalogue",
  "/platform/event-languages": "catalogue",
  "/platform/event-formats": "catalogue",
  "/platform/cities": "catalogue",
  "/platform/payments": "payments",
  "/platform/subscriptions": "payments",
  "/platform/purchases": "plan_purchases",
  "/platform/money": "money",
  "/platform/payouts": "payouts",
  "/platform/plans": "pricing",
  "/platform/pricing": "pricing",
  "/platform/reports": "overview",
  "/platform/lookup": "overview",
  "/platform/audit-logs": "overview",
  "/platform/support": "support",
  "/platform/data-requests": "data_requests",
  "/platform/newsletter": "outreach",
  "/platform/early-access": "outreach",
  "/platform/notification-log": "outreach",
  "/platform/broadcasts": "broadcasts",
  "/platform/site-pages": "site_pages",
  "/platform/settings": "settings",
};

/** Staff see the home page and the screens of the areas open to them. Administrator accounts are never theirs. */
export function navForUser(items: NavItem[], role: string | null | undefined, access: Record<string, string> | null | undefined): NavItem[] {
  if (role !== "support" && role !== "finance") return items;
  return items.filter((item) => {
    if (item.path === HOME_PATH) return true;
    const level = access?.[NAV_AREA[item.path] ?? ""];
    return level === "view" || level === "manage";
  });
}

export function DashboardLayout() {
  const { user } = useAuth();
  const workspaceName = user?.fullName || "Platform Admin";

  return (
    <Shell
      navItems={navForUser(platformNavItems, user?.platformRole, user?.platformAccess)}
      mobileNavItems={navForUser(mobileNavItems, user?.platformRole, user?.platformAccess)}
      homePath={HOME_PATH}
      brandLabel="ExhibitTix Platform"
      workspaceName={workspaceName}
      profilePath="/platform/settings"
      settingsPath="/platform/settings"
    />
  );
}
