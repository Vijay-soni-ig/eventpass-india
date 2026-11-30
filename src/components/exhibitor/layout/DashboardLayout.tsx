import {
  LayoutDashboard,
  Building2,
  Calendar,
  Store,
  CreditCard,
  Users,
  QrCode,
  BarChart3,
  Settings,
  ClipboardList,
  FileText,
  ShieldCheck,
  Target,
  Compass,
  LifeBuoy,
  Search,
  UserRound,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DashboardLayout as Shell } from "@/components/dashboard/DashboardLayout";
import type { NavItem } from "@/components/dashboard/DashboardSidebar";
import { useAuth } from "@/hooks/useAuth";
import { useBusiness } from "@/hooks/exhibitor/useBusiness";
import { useMyExhibitorBusinesses } from "@/hooks/exhibitor/useExhibitorMembers";
import { getActiveExhibitorBusinessId, setActiveExhibitorBusinessId } from "@/lib/apiClient";
import { filterNavByPermission, hasExhibitorPermission, hasExhibitorPermissionForBusiness } from "@/lib/permissions";

const HOME_PATH = "/exhibitor-dashboard";

const allNavItems: NavItem[] = [
  { label: "Dashboard", icon: LayoutDashboard, path: "/exhibitor-dashboard" },
  { label: "Discover", icon: Compass, path: "/exhibitor-dashboard/discover" },
  { label: "My Business", icon: Building2, path: "/exhibitor-dashboard/business", permission: "exhibitorBusiness:view" },
  { label: "My Participations", icon: ClipboardList, path: "/exhibitor-dashboard/participations", permission: "exhibitionExhibitor:view" },
  { label: "KYC Verification", icon: ShieldCheck, path: "/exhibitor-dashboard/kyc", permission: "document:manage" },
  { label: "Documents", icon: FileText, path: "/exhibitor-dashboard/documents", permission: "document:view" },
  { label: "Leads", icon: Target, path: "/exhibitor-dashboard/leads", permission: "lead:view" },
  { label: "Exhibitions", icon: Calendar, path: "/exhibitor-dashboard/exhibitions", permission: "exhibitionExhibitor:view" },
  { label: "Stalls", icon: Store, path: "/exhibitor-dashboard/stalls", permission: "exhibitionExhibitor:view" },
  { label: "Sales", icon: CreditCard, path: "/exhibitor-dashboard/sales", permission: "exhibitorPayment:view" },
  { label: "Attendees", icon: Users, path: "/exhibitor-dashboard/attendees", permission: "lead:view" },
  { label: "Scanner", icon: QrCode, path: "/exhibitor-dashboard/scanner", permission: "scanner:use" },
  { label: "Analytics", icon: BarChart3, path: "/exhibitor-dashboard/analytics", permission: "lead:view" },
  { label: "Support", icon: LifeBuoy, path: "/exhibitor-dashboard/support", permission: "exhibitorBusiness:view" },
  { label: "Settings", icon: Settings, path: "/exhibitor-dashboard/settings" },
];

// Phone bottom bar: the five everyday destinations. Everything else (Leads, Documents,
// Analytics, Settings, ...) stays reachable from the menu sheet, which lists allNavItems.
const allMobileNavItems: NavItem[] = [
  { label: "Home", icon: LayoutDashboard, path: "/exhibitor-dashboard" },
  { label: "Search", icon: Search, path: "/exhibitor-dashboard/discover" },
  { label: "Bookings", icon: ClipboardList, path: "/exhibitor-dashboard/participations", permission: "exhibitionExhibitor:view" },
  { label: "Support", icon: LifeBuoy, path: "/exhibitor-dashboard/support", permission: "exhibitorBusiness:view" },
  { label: "Profile", icon: UserRound, path: "/exhibitor-dashboard/business", permission: "exhibitorBusiness:view" },
];

export function DashboardLayout() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const membershipsQuery = useMyExhibitorBusinesses();
  const memberships = membershipsQuery.data ?? [];
  const { data: business } = useBusiness();
  const [selectedBusinessId, setSelectedBusinessId] = useState(
    () => getActiveExhibitorBusinessId() ?? ""
  );

  useEffect(() => {
    if (!membershipsQuery.isSuccess) return;

    if (memberships.length === 0) {
      if (selectedBusinessId) {
        setActiveExhibitorBusinessId(null);
        setSelectedBusinessId("");
        void queryClient.invalidateQueries({ queryKey: ["business"] });
        void queryClient.invalidateQueries({ queryKey: ["exhibitor-lead-analytics"] });
      }
      return;
    }

    if (memberships.length === 1) {
      const onlyBusinessId = memberships[0].exhibitorBusinessId;
      if (selectedBusinessId !== onlyBusinessId) {
        setActiveExhibitorBusinessId(onlyBusinessId);
        setSelectedBusinessId(onlyBusinessId);
        void queryClient.invalidateQueries({ queryKey: ["exhibitor-lead-analytics"] });
      }
      return;
    }

    if (selectedBusinessId && !memberships.some((membership) => membership.exhibitorBusinessId === selectedBusinessId)) {
      setActiveExhibitorBusinessId(null);
      setSelectedBusinessId("");
      void queryClient.invalidateQueries({ queryKey: ["exhibitor-lead-analytics"] });
    }
  }, [membershipsQuery.isSuccess, memberships, selectedBusinessId, queryClient]);

  const handleBusinessChange = (businessId: string) => {
    setActiveExhibitorBusinessId(businessId);
    setSelectedBusinessId(businessId);
    void queryClient.invalidateQueries({ queryKey: ["business"] });
    void queryClient.invalidateQueries({ queryKey: ["exhibitor-lead-analytics"] });
  };

  const selectedMembership = memberships.find(
    (membership) => membership.exhibitorBusinessId === selectedBusinessId
  );
  const workspaceName = business?.companyName || selectedMembership?.business.companyName || user?.fullName || "Exhibitor";
  const permissionBusinessId = selectedBusinessId || (memberships.length === 1 ? memberships[0].exhibitorBusinessId : undefined);
  const hasPermission = (permission: Parameters<typeof hasExhibitorPermissionForBusiness>[2]) =>
    permission === "exhibitorPayment:view"
      ? hasExhibitorPermission(user?.roles, permission)
      : hasExhibitorPermissionForBusiness(user?.roles, permissionBusinessId, permission);
  const navItems = filterNavByPermission(allNavItems, hasPermission);
  const mobileNavItems = filterNavByPermission(allMobileNavItems, hasPermission);

  return (
    <>
      {memberships.length > 1 && (
        <div className="sticky top-0 z-20 border-b border-border bg-background/95 px-4 py-3 backdrop-blur">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3">
            <div className="flex flex-col gap-0.5">
              <span className="text-sm font-medium text-muted-foreground">Active business</span>
              <span className="text-xs text-muted-foreground">Used for applications, profile, bank, team and document management.</span>
            </div>
            <Select value={selectedBusinessId || undefined} onValueChange={handleBusinessChange}>
              <SelectTrigger className="w-full min-w-0 max-w-sm" aria-label="Select active exhibitor business">
                <SelectValue placeholder="Choose a business" />
              </SelectTrigger>
              <SelectContent>
                {memberships.map((membership) => (
                  <SelectItem key={membership.exhibitorBusinessId} value={membership.exhibitorBusinessId}>
                    {membership.business.companyName || "Unnamed business"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      )}
      <Shell
        navItems={navItems}
        mobileNavItems={mobileNavItems}
        homePath={HOME_PATH}
        brandLabel="ExhibitTix Exhibitor"
        workspaceName={workspaceName}
        profilePath="/exhibitor-dashboard/business/profile"
        settingsPath="/exhibitor-dashboard/settings"
      />
    </>
  );
}
