import { useEffect, useRef, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { CalendarSearch, Download, Home, Ticket, UserRound, WifiOff, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { isOlder } from "@/components/app/appVersion";
import { keepTickets } from "@/components/app/keepTickets";
import { useAuth } from "@/hooks/useAuth";
import { api } from "@/lib/apiClient";
import { appInfo } from "@/lib/nativeApp";
import { useOnline } from "@/lib/offlineMap";
import { cn } from "@/lib/utils";

/** The pages people start from. Others (an event, checkout, a dashboard) have their own buttons at the bottom. */
const TAB_PAGES = /^\/(events|my-tickets|saved-events|interested|following|notifications|expo-calendar|account\/(settings|support))?\/?$/;
/** Tickets are looked at again this long after the last time. */
const KEEP_AGAIN_MS = 10 * 60_000;

/** The app was opened, not walked back to the first page. */
const JUST_OPENED_MS = 10_000;

/** What the app adds around the website's pages: tabs, a word when there is no internet, and tickets kept on the phone. */
export default function AppShell() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const online = useOnline();
  const keptAt = useRef<{ user: string; at: number } | null>(null);
  const userId = user?.id ?? null;
  const onTickets = pathname === "/my-tickets";

  useEffect(() => {
    if (!userId || !online) return;
    const keep = () => {
      const last = keptAt.current;
      // A ticket may just have been bought when "My tickets" is opened.
      const enough = last?.user === userId && Date.now() - last.at < (onTickets ? 60_000 : KEEP_AGAIN_MS);
      if (enough || document.visibilityState !== "visible") return;
      keptAt.current = { user: userId, at: Date.now() };
      void keepTickets();
    };
    // After the page itself has loaded.
    const timer = window.setTimeout(keep, 2000);
    document.addEventListener("visibilitychange", keep);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", keep);
    };
  }, [userId, online, onTickets]);

  useEffect(() => {
    // Opened at the gate without internet: the ticket is what they came for.
    if (!online && userId && pathname === "/" && performance.now() < JUST_OPENED_MS) navigate("/my-tickets", { replace: true });
  }, [online, userId, pathname, navigate]);

  const tabs = TAB_PAGES.test(pathname);
  return (
    <>
      <div role="status">
        {!online && (
          <p className="flex items-center justify-center gap-2 bg-warning/15 px-4 py-2 text-center text-sm text-warning-ink">
            <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
            No internet. {userId ? "Your tickets and their hall maps still open." : "Some pages will not open."}
          </p>
        )}
      </div>
      {tabs && <AppTabs accountPath={userId ? "/account/settings" : "/auth"} />}
      <UpdateNeeded />
    </>
  );
}

function AppTabs({ accountPath }: { accountPath: string }) {
  useEffect(() => {
    // Room for the tabs under the page's last line.
    document.body.style.paddingBottom = "4rem";
    return () => {
      document.body.style.paddingBottom = "";
    };
  }, []);
  const tabs: Array<{ to: string; label: string; icon: LucideIcon }> = [
    { to: "/", label: "Home", icon: Home },
    { to: "/events", label: "Events", icon: CalendarSearch },
    { to: "/my-tickets", label: "Tickets", icon: Ticket },
    { to: accountPath, label: accountPath === "/auth" ? "Log in" : "Account", icon: UserRound },
  ];
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card print:hidden">
      <ul className="mx-auto grid max-w-md grid-cols-4">
        {tabs.map(({ to, label, icon: Icon }) => (
          <li key={to}>
            <NavLink
              to={to}
              end
              className={({ isActive }) => cn("flex h-16 flex-col items-center justify-center gap-1 text-xs font-medium", isActive ? "text-primary dark:text-info-ink" : "text-muted-foreground")}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              {label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** An app that has become too old for our server says so, instead of failing in odd places. */
function UpdateNeeded() {
  const [storeUrl, setStoreUrl] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    void (async () => {
      const app = await appInfo();
      if (!app) return;
      const need = await api.get<{ minVersion: string | null; storeUrl: string | null }>(`/api/app-version?platform=${app.platform}`);
      if (need.minVersion && isOlder(app.version, need.minVersion)) setStoreUrl(need.storeUrl);
    })().catch(() => undefined);
  }, []);
  if (storeUrl === undefined) return null;
  return (
    <div role="alertdialog" aria-modal="true" aria-label="Update the app" className="fixed inset-0 z-[100] flex items-center justify-center bg-background p-4">
      <EmptyState
        icon={Download}
        title="Update ExhibitTix"
        description="This version of the app is too old to work well. The new one takes a minute, and your tickets stay."
        action={storeUrl ? <Button asChild><a href={storeUrl} target="_blank" rel="noreferrer">Update now</a></Button> : undefined}
      />
    </div>
  );
}
