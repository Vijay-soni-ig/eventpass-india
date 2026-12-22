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

// Mirrors server/src/lib/platformRoles.ts: what each staff role does not see. The API is what enforces it.
const HIDDEN_FOR_ROLE: Record<"support" | "finance", string[]> = {
  support: ["/platform/admins", "/platform/settings", "/platform/payouts", "/platform/pricing", "/platform/plans", "/platform/money", "/platform/broadcasts", "/platform/site-pages"],
  finance: ["/platform/admins", "/platform/settings", "/platform/support", "/platform/data-requests", "/platform/early-access", "/platform/notification-log", "/platform/broadcasts", "/platform/site-pages", "/platform/newsletter"],
};

export function navForRole(items: NavItem[], role: string | null | undefined): NavItem[] {
  if (role !== "support" && role !== "finance") return items;
  return items.filter((item) => !HIDDEN_FOR_ROLE[role].some((p) => item.path === p || item.path.startsWith(`${p}/`)));
}

export function DashboardLayout() {
  const { user } = useAuth();
  const workspaceName = user?.fullName || "Platform Admin";

  return (
    <Shell
      navItems={navForRole(platformNavItems, user?.platformRole)}
      mobileNavItems={navForRole(mobileNavItems, user?.platformRole)}
      homePath={HOME_PATH}
      brandLabel="ExhibitTix Platform"
      workspaceName={workspaceName}
      profilePath="/platform/settings"
      settingsPath="/platform/settings"
    />
  );
}
