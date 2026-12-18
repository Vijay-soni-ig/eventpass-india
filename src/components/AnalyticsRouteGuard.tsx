import { useEffect, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { analyticsTagLoaded, isAnalyticsBlockedPath } from "@/lib/analyticsConsent";

/**
 * The analytics tag is only ever added on a full page load of an allowed page, but the app moves between
 * pages without reloading. When the tag is on the page and the visitor opens a sign-in, ticket or payment
 * page, load that page afresh so the tag is gone, and show nothing of it until then.
 */
export function AnalyticsRouteGuard({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const mustReload = analyticsTagLoaded() && isAnalyticsBlockedPath(pathname);
  useEffect(() => {
    if (mustReload) window.location.reload();
  }, [mustReload]);
  return mustReload ? null : <>{children}</>;
}
