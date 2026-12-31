import { useEffect, useState, type ReactNode } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { DEFAULT_TITLE } from "@/lib/seo";
import { dashboardPageTitle } from "@/lib/dashboardTitle";
import { DashboardSidebar, type NavItem } from "./DashboardSidebar";
import { DashboardHeader } from "./DashboardHeader";
import { MobileNavigation } from "./MobileNavigation";
import { NavTabs } from "./NavTabs";
import { groupNavByTabs, tabsFor, type TabGroup } from "@/lib/navTabs";
import { PageTransition } from "@/components/exhibitor/layout/PageTransition";

interface DashboardLayoutProps {
  navItems: NavItem[];
  mobileNavItems: NavItem[];
  homePath: string;
  brandLabel: string;
  workspaceName: string;
  profilePath: string;
  settingsPath: string;
  /** Areas shown as one menu item, with their pages as tabs. */
  tabGroups?: TabGroup[];
  /** Shown in place of the page when the person may not open it; the menu stays. */
  blocked?: ReactNode;
}

/**
 * Shared shell (sidebar + header + mobile nav + page transition) used by
 * both the Exhibitor and Organizer dashboards. Each portal supplies its own
 * nav items, branding and workspace label — nothing here is portal-specific.
 */
export function DashboardLayout({
  navItems,
  mobileNavItems,
  homePath,
  brandLabel,
  workspaceName,
  profilePath,
  settingsPath,
  tabGroups = [],
  blocked,
}: DashboardLayoutProps) {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { pathname } = useLocation();
  const menuItems = groupNavByTabs(navItems, tabGroups);
  const tabs = tabsFor(navItems, tabGroups, pathname);

  // Give each screen its own tab title. A page that sets its own title (its effect runs before this one) keeps it.
  useEffect(() => {
    if (document.title !== DEFAULT_TITLE) return;
    const title = dashboardPageTitle(pathname, navItems, brandLabel);
    if (title) document.title = title;
  }, [pathname, navItems, brandLabel]);

  return (
    <div className="flex h-[calc(100vh-var(--app-banner-h,0px))] supports-[height:100dvh]:h-[calc(100dvh-var(--app-banner-h,0px))] min-h-0 overflow-hidden bg-background">
      <DashboardSidebar
        collapsed={sidebarCollapsed}
        onToggle={() => setSidebarCollapsed(!sidebarCollapsed)}
        navItems={menuItems}
        homePath={homePath}
        brandLabel={brandLabel}
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <DashboardHeader
          onMenuToggle={() => setMobileMenuOpen(true)}
          workspaceName={workspaceName}
          profilePath={profilePath}
          settingsPath={settingsPath}
        />
        <main id="dashboard-main-content" tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto p-4 pb-20 md:p-6 md:pb-20 lg:pb-6">
          <PageTransition>
            {tabs && <NavTabs {...tabs} />}
            {blocked ?? <Outlet />}
          </PageTransition>
        </main>
      </div>
      <MobileNavigation
        navItems={mobileNavItems}
        allNavItems={menuItems}
        homePath={homePath}
        brandLabel={brandLabel}
        menuOpen={mobileMenuOpen}
        onMenuOpenChange={setMobileMenuOpen}
      />
    </div>
  );
}
