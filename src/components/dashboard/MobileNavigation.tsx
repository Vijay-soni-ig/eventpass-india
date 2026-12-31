import { NavLink, useLocation } from "react-router-dom";
import { cn } from "@/lib/utils";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { NavItem } from "./DashboardSidebar";
import { groupNavItems } from "@/lib/navGroups";

/** A bottom-bar item with this path opens the menu with every section instead of going to a page. */
export const MENU_PATH = "#menu";

interface MobileNavigationProps {
  navItems: NavItem[];
  allNavItems: NavItem[];
  homePath: string;
  brandLabel: string;
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
}

export function MobileNavigation({
  navItems,
  allNavItems,
  homePath,
  brandLabel,
  menuOpen,
  onMenuOpenChange,
}: MobileNavigationProps) {
  const { pathname } = useLocation();
  return (
    <>
      <nav aria-label="Primary mobile navigation" className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-card/95 backdrop-blur-md border-t border-border safe-area-bottom">
        <div className="flex items-center justify-around h-16 px-1">
          {navItems.map((item) => item.path === MENU_PATH ? (
            <button key={item.path} type="button" aria-haspopup="dialog" onClick={() => onMenuOpenChange(true)} className="flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg px-0.5 py-2 text-muted-foreground transition-all duration-200 hover:text-foreground active:scale-95">
              <span className="rounded-lg p-1.5"><item.icon className="h-5 w-5" aria-hidden="true" /></span>
              <span className="max-w-full truncate text-xs font-medium">{item.label}</span>
            </button>
          ) : (
            <NavLink
              key={item.path}
              to={item.path}
              end={item.path === homePath}
              className={({ isActive }) =>
                cn(
                  "flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-0.5 py-2 rounded-lg transition-all duration-200 [&>span]:max-w-full [&>span]:truncate",
                  "active:scale-95",
                  isActive ? "text-primary" : "text-muted-foreground hover:text-foreground"
                )
              }
            >
              {({ isActive }) => (
                <>
                  <div className={cn("p-1.5 rounded-lg transition-all duration-200", isActive && "bg-primary/10")}>
                    <item.icon className="w-5 h-5" />
                  </div>
                  <span className="text-xs font-medium">{item.label}</span>
                </>
              )}
            </NavLink>
          ))}
        </div>
      </nav>

      <Sheet open={menuOpen} onOpenChange={onMenuOpenChange}>
        <SheetContent side="left" className="w-[min(20rem,85vw)] p-0">
          <SheetHeader className="border-b border-border px-5 py-5 pr-12 text-left">
            <SheetTitle>{brandLabel}</SheetTitle>
            <SheetDescription>All sections available to your current role.</SheetDescription>
          </SheetHeader>
          <nav aria-label="All workspace sections" className="h-[calc(100%-5.5rem)] overflow-y-auto overscroll-contain p-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
            {groupNavItems(allNavItems).map((group, index) => {
              const headingId = group.section ? `mobile-nav-heading-${index}` : undefined;
              return (
                <div key={group.section ?? `group-${index}`} className={index === 0 ? undefined : "mt-4"}>
                  {group.section && (
                    <p id={headingId} className="px-3 pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      {group.section}
                    </p>
                  )}
                  <ul className="space-y-1" aria-labelledby={headingId}>
                    {group.items.map((item) => (
                      <li key={item.path}>
                        <NavLink
                          to={item.path}
                          end={item.path === homePath}
                          onClick={() => onMenuOpenChange(false)}
                          className={({ isActive }) =>
                            cn(
                              "flex min-h-11 items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors",
                              isActive || (item.alsoActivePrefixes ?? []).some((prefix) => pathname.startsWith(prefix))
                                ? "bg-primary/10 font-medium text-primary dark:text-info-ink"
                                : "text-muted-foreground hover:bg-muted hover:text-foreground"
                            )
                          }
                        >
                          <item.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>{item.label}</span>
                        </NavLink>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </nav>
        </SheetContent>
      </Sheet>
    </>
  );
}
