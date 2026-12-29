// Google tag (GTM-WX9MCXGW). Loaded from this file so the CSP needs no 'unsafe-inline'.
// It loads ONLY after the visitor accepts analytics in the cookie notice (stored in localStorage), and never on pages where
// people sign in, reset a password, buy a ticket or pay: a tag manager can run any script configured in its container.
(function () {
  var KEY = "exhibittix-analytics-consent";
  // Keep in step with isAnalyticsBlockedPath in src/lib/analyticsConsent.ts (a test compares them).
  function blockedPath(path) {
    return /^\/(auth|forgot-password|reset-password|account|my-tickets|feedback|together|stamp|expo-pass|badge-desk|stall|my-expo)(\/|$)/.test(path) || /\/(tickets|checkout|payments?|billing)(\/|$)/.test(path);
  }
  function sensitivePage() {
    return blockedPath(window.location.pathname);
  }
  function load() {
    if (window.__exhibittixTagLoaded || sensitivePage()) return;
    window.__exhibittixTagLoaded = true;
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({ "gtm.start": new Date().getTime(), event: "gtm.js" });
    var script = document.createElement("script");
    script.async = true;
    script.src = "https://www.googletagmanager.com/gtm.js?id=GTM-WX9MCXGW";
    document.head.appendChild(script);
  }
  window.exhibittixLoadAnalytics = load;
  window.exhibittixAnalyticsBlockedPath = blockedPath;
  var stored = null;
  try { stored = window.localStorage.getItem(KEY); } catch (e) { stored = null; }
  if (stored === "granted") load();
})();
