import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { isAnalyticsBlockedPath, readAnalyticsConsent, saveAnalyticsConsent } from "@/lib/analyticsConsent";

/** Asks once whether anonymous usage analytics may run. Nothing loads until the visitor accepts; declining is as easy as accepting. */
export function CookieNotice() {
  const [choice, setChoice] = useState(() => readAnalyticsConsent());
  const { pathname } = useLocation();
  // Automated browsers (end-to-end tests, crawlers driven by WebDriver) can't give consent and the banner would sit on top of their clicks.
  if (choice || (typeof navigator !== "undefined" && navigator.webdriver)) return null;
  // Analytics never run on sign-in, ticket or payment pages, so don't ask there and cover the form; ask on the next page.
  if (isAnalyticsBlockedPath(pathname)) return null;

  const decide = (value: "granted" | "denied") => {
    saveAnalyticsConsent(value);
    setChoice(value);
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
