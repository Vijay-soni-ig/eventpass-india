import {
  LayoutDashboard,
  Building2,
  Landmark,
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
  { label: "Organizers", icon: Landmark, path: "/platform/organizers" },
  { label: "Exhibitions", icon: Calendar, path: "/platform/exhibitions" },
  { label: "Event categories", icon: Tags, path: "/platform/event-categories" },
  { label: "Event languages", icon: Languages, path: "/platform/event-languages" },
  { label: "Event formats", icon: LayoutList, path: "/platform/event-formats" },
  { label: "Cities", icon: MapPinned, path: "/platform/cities" },
  { label: "Homepage banners", icon: GalleryHorizontal, path: "/platform/banners" },
  { label: "Exhibitors", icon: Store, path: "/platform/exhibitors" },
  { label: "KYC review", icon: ShieldCheck, path: "/platform/exhibitors/kyc-review" },
  { label: "Visitors", icon: Users, path: "/platform/visitors" },
  { label: "Payments", icon: CreditCard, path: "/platform/payments" },
  { label: "Subscriptions", icon: Repeat, path: "/platform/subscriptions" },
  { label: "Plans", icon: Layers, path: "/platform/plans" },
  { label: "Plan purchases", icon: Receipt, path: "/platform/purchases" },
  { label: "Fees & pricing", icon: Percent, path: "/platform/pricing" },
  { label: "Reports", icon: FileBarChart, path: "/platform/reports" },
  { label: "Support", icon: LifeBuoy, path: "/platform/support" },
  { label: "Data requests", icon: ShieldCheck, path: "/platform/data-requests" },
  { label: "Audit logs", icon: ScrollText, path: "/platform/audit-logs" },
  { label: "System settings", icon: Settings, path: "/platform/settings" },
];

const mobileNavItems: NavItem[] = [
  { label: "Home", icon: LayoutDashboard, path: "/platform" },
  { label: "Orgs", icon: Landmark, path: "/platform/organizers" },
  { label: "Events", icon: Calendar, path: "/platform/exhibitions" },
  { label: "KYC", icon: ShieldCheck, path: "/platform/exhibitors/kyc-review" },
  { label: "Payments", icon: CreditCard, path: "/platform/payments" },
  { label: "Settings", icon: Settings, path: "/platform/settings" },
];

export function DashboardLayout() {
  const { user } = useAuth();
  const workspaceName = user?.fullName || "Platform Admin";

  return (
    <Shell
      navItems={platformNavItems}
      mobileNavItems={mobileNavItems}
      homePath={HOME_PATH}
      brandLabel="ExhibitTix Platform"
      workspaceName={workspaceName}
      profilePath="/platform/settings"
      settingsPath="/platform/settings"
    />
  );
}
