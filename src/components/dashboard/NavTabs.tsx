import { NavLink } from "react-router-dom";

/** Tabs at the top of the pages that share one menu item. */
export function NavTabs({ label, tabs }: { label: string; tabs: { label: string; path: string }[] }) {
  return (
    <nav aria-label={`${label} pages`} className="mb-6 flex gap-1 overflow-x-auto border-b">
      {tabs.map((tab) => (
        <NavLink
          key={tab.path}
          to={tab.path}
          end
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
