import { useEffect, useMemo, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { cn } from "@/lib/utils";
import type { LucideIcon } from "lucide-react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import type { Permission } from "@/lib/permissions";
import { groupNavItems, isNavItemActive, readClosedSections, writeClosedSections } from "@/lib/navGroups";

export interface NavItem {
  label: string;
  icon: LucideIcon;
  path: string;
  /** Omit for items every member of the portal should see (e.g. Dashboard,
   *  Settings). When set, the portal's DashboardLayout filters the item out
   *  for users who lack this permission in any of their memberships there. */
  permission?: Permission;
  /** Extra path prefixes that should also highlight this item. */
  alsoActivePrefixes?: string[];
  /** Optional group heading. A heading is shown whenever this differs from the previous item's section. */
  section?: string;
}

interface DashboardSidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  navItems: NavItem[];
  homePath: string;
  brandLabel: string;
}

export function DashboardSidebar({ collapsed, onToggle, navItems, homePath, brandLabel }: DashboardSidebarProps) {
  const { pathname } = useLocation();
  const groups = useMemo(() => groupNavItems(navItems), [navItems]);
  // Groups start open; the ones a user folds away stay folded on this device.
  const [closedSections, setClosedSections] = useState<Set<string>>(() => readClosedSections(homePath));

  const activeSection = groups.find((group) => group.items.some((item) => isNavItemActive(item, pathname, homePath)))?.section;
  // Opening a page always shows its group, so the current page is never hidden.
  useEffect(() => {
    if (!activeSection) return;
    setClosedSections((current) => {
      if (!current.has(activeSection)) return current;
      const next = new Set(current);
      next.delete(activeSection);
      writeClosedSections(homePath, next);
      return next;
    });
  }, [activeSection, homePath]);

  const toggleSection = (section: string) =>
    setClosedSections((current) => {
      const next = new Set(current);
      if (next.has(section)) next.delete(section);
      else next.add(section);
      writeClosedSections(homePath, next);
      return next;
    });

  return (
    <aside
      className={cn(
        "hidden h-full min-h-0 shrink-0 overflow-hidden lg:flex bg-card border-r border-border flex-col transition-all duration-200",
        collapsed ? "w-14" : "w-56"
      )}
    >
      {/* Logo */}
      <div className="h-14 flex items-center px-3 border-b border-border">
        <div className="flex items-center gap-2.5">
          <img src="/brand/logo-symbol.svg" alt="" width={28} height={28} className="h-7 w-7 flex-shrink-0 object-contain" />
          {!collapsed && <span className="font-medium text-foreground text-sm">{brandLabel}</span>}
        </div>
      </div>

      {/* Navigation */}
      <nav aria-label="Workspace navigation" className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-3">
        {groups.map((group, groupIndex) => {
          const open = collapsed || !group.section || !closedSections.has(group.section);
          const listId = group.section ? `nav-group-${groupIndex}` : undefined;
          return (
            <div key={group.section ?? `group-${groupIndex}`}>
              {group.section && (
                collapsed
                  ? <div aria-hidden="true" className="mx-4 mb-1 mt-2 border-t border-border" />
                  : (
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-controls={listId}
                      onClick={() => toggleSection(group.section!)}
                      className="mx-2 mt-2 flex w-[calc(100%-1rem)] items-center justify-between rounded-md px-2.5 py-1 text-xs leading-4 font-medium uppercase tracking-wide text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      <span>{group.section}</span>
                      <ChevronDown aria-hidden="true" className={cn("h-3.5 w-3.5 transition-transform duration-200", !open && "-rotate-90")} />
                    </button>
                  )
              )}
              {open && (
                <ul id={listId} className="space-y-0.5 px-2">
                  {group.items.map((item) => (
                    <li key={item.path}>
                      <NavLink
                        to={item.path}
                        end={item.path === homePath}
                        title={collapsed ? item.label : undefined}
                        className={({ isActive }) => {
                          const active = isActive || (item.alsoActivePrefixes ?? []).some((prefix) => pathname.startsWith(prefix));
                          return cn(
                            "flex min-h-11 items-center gap-2.5 px-2.5 py-2 rounded-md text-sm transition-all duration-200 lg:min-h-0",
                            "hover:bg-muted active:scale-[0.98]",
                            active
                              ? "bg-primary/10 text-primary dark:text-info-ink font-medium"
                              : "text-muted-foreground hover:text-foreground hover:-translate-x-0.5"
                          );
                        }}
                      >
                        <item.icon className="w-4 h-4 flex-shrink-0" />
                        {collapsed ? <span className="sr-only">{item.label}</span> : <span>{item.label}</span>}
                      </NavLink>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </nav>

      {/* Collapse Toggle */}
      <button
        type="button"
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        aria-expanded={!collapsed}
        onClick={onToggle}
        className="h-10 flex items-center justify-center border-t border-border text-muted-foreground hover:text-foreground transition-colors"
      >
        {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
      </button>
    </aside>
  );
}
