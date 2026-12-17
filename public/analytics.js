// Google tag (GTM-WX9MCXGW). Loaded from here so the CSP needs no 'unsafe-inline'.
// It is NOT loaded on pages where people sign in, reset a password, buy a ticket or pay: a tag manager can run any
// script configured in its container, and those pages handle passwords, one-time codes and payment steps.
(function () {
  var path = window.location.pathname;
  var sensitive = /^\/(auth|forgot-password|reset-password|account)(\/|$)/.test(path) || /\/(tickets|checkout|payments?|billing)(\/|$)/.test(path);
  if (sensitive) return;
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push({ "gtm.start": new Date().getTime(), event: "gtm.js" });
  var script = document.createElement("script");
  script.async = true;
  script.src = "https://www.googletagmanager.com/gtm.js?id=GTM-WX9MCXGW";
  document.head.appendChild(script);
})();
