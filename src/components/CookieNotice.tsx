import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import {
  analyticsTagLoaded,
  clearAnalyticsCookies,
  COOKIE_SETTINGS_EVENT,
  isAnalyticsBlockedPath,
  readAnalyticsConsent,
  saveAnalyticsConsent,
} from "@/lib/analyticsConsent";

/**
 * Asks once whether anonymous usage analytics may run. Nothing loads until the visitor accepts; declining is as easy as accepting.
 * The footer's "Cookie settings" button opens it again so the visitor can change their mind at any time.
 */
export function CookieNotice() {
  const [choice, setChoice] = useState(() => readAnalyticsConsent());
  // True when the visitor opened it from "Cookie settings": show it even where it normally stays hidden.
  const [reopened, setReopened] = useState(false);
  const { pathname } = useLocation();

  useEffect(() => {
    const reopen = () => {
      setReopened(true);
      setChoice(null);
    };
    window.addEventListener(COOKIE_SETTINGS_EVENT, reopen);
    return () => window.removeEventListener(COOKIE_SETTINGS_EVENT, reopen);
  }, []);

  if (choice) return null;
  if (!reopened) {
    // Automated browsers (end-to-end tests, crawlers driven by WebDriver) can't give consent and the banner would sit on top of their clicks.
    if (typeof navigator !== "undefined" && navigator.webdriver) return null;
    // Analytics never run on sign-in, ticket or payment pages, so don't ask there and cover the form; ask on the next page.
    if (isAnalyticsBlockedPath(pathname)) return null;
  }

  const decide = (value: "granted" | "denied") => {
    saveAnalyticsConsent(value);
    setChoice(value);
    setReopened(false);
    if (value === "denied" && analyticsTagLoaded()) {
      // The tag already runs on this page and can't be unloaded: clear its cookies and start the page fresh without it.
      clearAnalyticsCookies();
      window.location.reload();
    }
  };

  return (
    <section
      aria-label="Analytics choice"
      className="fixed inset-x-0 bottom-0 z-50 border-t bg-background p-4 shadow-lg"
    >
      <div className="mx-auto flex max-w-4xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          May we use anonymous usage analytics to improve ExhibitTix? We never use them on sign-in, ticket or payment pages.{" "}
          <Link to="/privacy" className="underline">Privacy Policy</Link>
        </p>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => decide("denied")}>No thanks</Button>
          <Button onClick={() => decide("granted")}>Allow analytics</Button>
        </div>
      </div>
    </section>
  );
}
