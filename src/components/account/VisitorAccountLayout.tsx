import type { ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { Bookmark, Heart, HelpCircle, LogOut, Star, Ticket, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { useAuth } from "@/hooks/useAuth";
import { cn } from "@/lib/utils";

const NAV: Array<{ to: string; label: string; short: string; icon: LucideIcon }> = [
  { to: "/my-tickets", label: "My tickets", short: "Tickets", icon: Ticket },
  { to: "/saved-events", label: "Saved events", short: "Saved", icon: Bookmark },
  { to: "/interested", label: "Interested", short: "Interested", icon: Star },
  { to: "/following", label: "Following", short: "Following", icon: Heart },
  { to: "/account/support", label: "Support", short: "Support", icon: HelpCircle },
];

/**
 * The one frame for every visitor account page (tickets, saved, interested, following, support), so moving
 * between them never changes the layout. A side card on a desktop; on a phone the same links become a row of
 * pills across the top.
 */
export function VisitorAccountLayout({ children, badges = {} }: { children: ReactNode; badges?: Partial<Record<string, number>> }) {
  const { user, signOut } = useAuth();
  const initials = (user?.fullName || user?.email || "?").slice(0, 2).toUpperCase();
  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main id="main-content" className="container mx-auto px-4 py-6 lg:py-8">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-4 lg:gap-8">
          <aside className="min-w-0 lg:col-span-1">
            <Card className="hidden lg:block lg:sticky lg:top-24">
              <CardContent className="p-6">
                <div className="mb-6 text-center">
                  <div className="mx-auto mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-primary text-2xl font-bold text-primary-foreground">{initials}</div>
                  <p className="font-display text-xl">{user?.fullName || "Visitor"}</p>
                  <p className="text-sm text-muted-foreground">{user?.email}</p>
                </div>
                <Separator className="my-6" />
                <nav aria-label="Your account" className="space-y-1">
                  {NAV.map((item) => (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      className={({ isActive }) => cn("flex min-h-11 w-full items-center gap-3 rounded-lg px-4 py-3 text-left transition-colors", isActive ? "bg-primary/10 text-primary dark:text-info-ink" : "text-foreground hover:bg-muted")}
                    >
                      <item.icon className="h-5 w-5" aria-hidden="true" />
                      <span className="font-medium">{item.label}</span>
                      {!!badges[item.to] && <span className="ml-auto rounded-full bg-accent px-2 py-0.5 text-xs font-medium text-accent-foreground">{badges[item.to]}</span>}
                    </NavLink>
                  ))}
                </nav>
                <Separator className="my-6" />
                <Button variant="ghost" className="w-full justify-start gap-3 text-destructive" onClick={() => signOut()}>
                  <LogOut className="h-5 w-5" aria-hidden="true" />
                  <span>Log out</span>
                </Button>
              </CardContent>
            </Card>
            {/* A phone shows all five at once, picture over a short word, so none hides off the edge. */}
            <nav aria-label="Your account" className="lg:hidden">
              <ul className="grid grid-cols-5 rounded-xl border border-border bg-card p-1">
                {NAV.map((item) => (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      aria-label={item.label}
                      className={({ isActive }) => cn("flex min-h-14 flex-col items-center justify-center gap-1 rounded-lg text-xs font-medium transition-colors", isActive ? "bg-primary/10 text-primary dark:text-info-ink" : "text-muted-foreground hover:bg-muted hover:text-foreground")}
                    >
                      <item.icon className="h-5 w-5" aria-hidden="true" />
                      {item.short}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </nav>
          </aside>
          <div className="min-w-0 lg:col-span-3">{children}</div>
        </div>
      </main>
      <Footer />
    </div>
  );
}

/** The heading block every account page starts with. */
export function AccountPageHeading({ title, description }: { title: string; description: string }) {
  return (
    <div className="mb-6">
      <h1 className="mb-2 font-display text-3xl font-semibold">{title}</h1>
      <p className="text-muted-foreground">{description}</p>
    </div>
  );
}
