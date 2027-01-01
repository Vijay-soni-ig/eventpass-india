import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { app } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

/**
 * Every registered route is called with no credentials. A route answers 401 unless it is listed in
 * `publicRoutes`. This reads the router the running app actually uses, so it also catches a route
 * mounted before its auth middleware or one added to a new file without any.
 */

type Layer = {
  route?: { path: string; methods: Record<string, boolean> };
  name: string;
  regexp: RegExp & { fast_slash?: boolean };
  handle: { stack?: Layer[] };
};

function mountPath(layer: Layer): string {
  if (layer.regexp.fast_slash) return "";
  const source = layer.regexp.source.replace(/^\^/, "").replace("\\/?(?=\\/|$)", "").split("\\/").join("/");
  if (/[()[\]*+?\\]/.test(source)) throw new Error(`Cannot read mount path from ${layer.regexp.source}`);
  return source;
}

function collectRoutes(stack: Layer[], prefix: string, into: Array<{ method: string; path: string }>) {
  for (const layer of stack) {
    if (layer.route) {
      for (const method of Object.keys(layer.route.methods)) {
        if (layer.route.methods[method]) into.push({ method: method.toUpperCase(), path: prefix + String(layer.route.path) });
      }
    } else if (layer.name === "router" && layer.handle.stack) {
      collectRoutes(layer.handle.stack, prefix + mountPath(layer), into);
    }
  }
}

function registeredRoutes(): Array<{ method: string; path: string }> {
  const routes: Array<{ method: string; path: string }> = [];
  collectRoutes((app as unknown as { _router: { stack: Layer[] } })._router.stack, "", routes);
  return routes;
}

/** Routes that are meant to answer without a login, grouped by the reason. */
const publicRouteGroups: Array<{ reason: string; routes: string[] }> = [
  { reason: "Sign in and sign up", routes: ["POST /api/auth/login", "POST /api/auth/signup"] },
  {
    reason: "Password recovery: the user is locked out, so it cannot require a login (answers identically for any email; token-based reset; rate limited)",
    routes: ["POST /api/auth/forgot-password", "POST /api/auth/reset-password"],
  },
  {
    reason: "Guest checkout email code: proving email ownership is how a guest signs in (generic 202 for any address; HMAC-hashed, single-use, attempt-limited and throttled codes; auth rate limited)",
    routes: ["POST /api/auth/email-code", "POST /api/auth/email-code/verify"],
  },
  {
    reason: "Sign in with Google: the signed ID token Google issued is the credential (signature, issuer, audience and expiry verified; verified email only; platform admins refused; auth rate limited). The config route only returns the public client id.",
    routes: ["POST /api/auth/google", "GET /api/auth/google/config"],
  },
  {
    reason: "Second step of an admin sign-in: the short-lived HMAC-signed challenge from a correct password is the credential, plus an authenticator or single-use recovery code (replay-safe, five misses lock it for 15 minutes; auth rate limited)",
    routes: ["POST /api/auth/login/2fa"],
  },
  {
    reason: "Stall orders: the secret on the stall's QR sign opens one price list, an order's own random id opens that order; a visitor can never mark it paid (rate limited)",
    routes: ["GET /api/stall-shop/:token", "POST /api/stall-shop/:token/orders", "GET /api/stall-shop/order/:orderId", "POST /api/stall-shop/order/:orderId/said-paid", "POST /api/stall-shop/order/:orderId/cancel"],
  },
  {
    reason: "Phone apps: the oldest version this server accepts and the store link, from server settings; no personal data",
    routes: ["GET /api/app-version/"],
  },
  {
    reason: "Self-service badge desk: the secret in the desk's link is the credential (stored hashed, removable), and a valid ticket QR code gives one badge of that event (rate limited)",
    routes: ["POST /api/badge-desk/open", "POST /api/badge-desk/print"],
  },
  {
    reason: "One-click unsubscribe from optional emails: the HMAC-signed token in the link names the user and the one notification type, so it cannot touch anyone or anything else (rate limited)",
    routes: ["POST /api/public/email-unsubscribe"],
  },
  {
    reason: "After-event feedback link: the HMAC-signed token names one event and one attendee, who must still hold a used ticket or a confirmed registration; it reads or writes only that person's answer for that event, only while feedback is open (rate limited)",
    routes: ["GET /api/public/event-feedback", "POST /api/public/event-feedback"],
  },
  { reason: "Health probes", routes: ["GET /api/health", "GET /api/health/ready"] },
  { reason: "Crawler files", routes: ["GET /robots.txt", "GET /sitemap.xml"] },
  { reason: "Link-preview page for chat apps and crawlers: published public events only, same set as the sitemap", routes: ["GET /share/event/:id"] },
  {
    reason: "Tickets and stall map for the organizer's own website: published public events only, read-only, the same facts as the public event page; only websites the organizer approved may frame it",
    routes: ["GET /embed/event/:id", "GET /embed/widget.css", "GET /embed/widget.js", "GET /embed/resize.js"],
  },
  { reason: "Crawler page for the search landing pages (a city, a category): only cities and categories with upcoming public events", routes: ["GET /share/landing"] },
  {
    reason: "Provider webhooks: authenticated by signature, not by login",
    routes: ["POST /api/webhooks/payments/:provider", "POST /api/webhooks/payments/:provider/accounts/:accountId", "POST /api/webhooks/payouts/razorpayx", "GET /api/webhooks/whatsapp/"],
  },
  { reason: "Public object storage for published media", routes: ["GET /api/storage/public/:key(*)"] },
  {
    reason: "Public forms and quotes visitors use before they have an account",
    routes: ["POST /api/public/demo-requests", "POST /api/public/contact-requests", "POST /api/public/expo-calendar/:slug/claim", "POST /api/public/early-access", "POST /api/public/newsletter", "POST /api/public/newsletter/unsubscribe", "POST /api/public/weekend-plan", "POST /api/public/weekend-plan/confirm", "POST /api/public/weekend-plan/stop", "GET /api/pricing/quote", "GET /api/pricing/plans"],
  },
  {
    reason: "Homepage banner clicks are counted for anonymous visitors (rate-limited, once per visitor per half hour)",
    routes: ["POST /api/public/home/banners/:id/click"],
  },
  {
    reason: "Looks at a published hall map are counted for anonymous visitors (rate-limited, totals only)",
    routes: ["POST /api/public/floor-plans/:id/views/:kind"],
  },
  {
    reason: "Anonymous visitor personalization",
    routes: ["POST /api/personalization/interactions", "GET /api/personalization/recommendations"],
  },
  {
    reason: "Public discovery and profile pages",
    routes: [
      "GET /api/public/discover",
      "GET /api/public/event-categories",
      "GET /api/public/event-languages",
      "GET /api/public/event-formats",
      "GET /api/public/cities",
      "GET /api/public/events/:id/qr.png",
      "GET /api/public/landing",
      "GET /api/public/landing-links",
      "GET /api/public/site-contact",
      "GET /api/public/site-pages/:slug",
      "GET /api/public/exchange-rates",
      "GET /api/public/event-filters",
      "GET /api/public/home/banners",
      "GET /api/public/home/spotlight",
      "GET /api/public/home/sections",
      "GET /api/public/event-category-counts",
      "GET /api/public/exhibitor-directory",
      "GET /api/public/expo-calendar",
      "GET /api/public/expo-calendar/:slug",
      "GET /api/assistant/",
      "GET /api/public/exhibitor-directory/:id",
      "GET /api/public/locations/countries",
      "GET /api/public/locations/countries/:code/states",
      "GET /api/public/locations/countries/:code/cities",
      "GET /api/public/locations/countries/:code/city-state",
      "GET /api/public/event-cities",
      "GET /api/public/organizer-cities",
      "GET /api/public/events/:id/series",
      "GET /api/public/events",
      "GET /api/public/events/:id",
      "GET /api/public/events/:id/stalls-summary",
      "GET /api/public/events/:id/participants",
      "GET /api/public/events/:id/participants/:participantId/media",
      "GET /api/public/events/:id/participants/:participantId/profile",
      "GET /api/public/events/:id/participants/:participantId/sessions",
      "GET /api/public/events/:id/partners/specialized",
      "GET /api/public/events/:id/sessions",
      "GET /api/public/events/:id/sponsors",
      "GET /api/public/events/:id/seats",
      "GET /api/public/events/:id/seats/state",
      "GET /api/public/events/:id/tickets",
      "GET /api/public/events/:id/vendors/specialized",
      "GET /api/public/events/:id/venue-maps",
      "GET /api/public/exhibitions",
      "GET /api/public/exhibitions/:id",
      "GET /api/public/exhibitions/:id/exhibitors",
      "GET /api/public/exhibitions/:id/floor-plan",
      "GET /api/public/exhibitions/:id/floor-plans",
      "GET /api/public/organizers/:slug",
      "GET /api/public/organizers/:slug/events",
      "GET /api/public/organizers/:slug/gallery",
      "GET /api/team-invitations/:token",
      "GET /api/seat-groups/:token",
    ],
  },
];
const publicRoutes = new Set(publicRouteGroups.flatMap((group) => group.routes));

let baseUrl: string;
let stop: () => Promise<void>;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await stop();
  await prisma.$disconnect();
});

function concretePath(path: string): string {
  return path.replace(/:[A-Za-z0-9_]+(\([^)]*\))?\*?/g, "00000000-0000-4000-8000-000000000000");
}

test("every route that is not listed as public rejects a request with no credentials", async () => {
  const routes = registeredRoutes();
  assert.ok(routes.length > 300, `expected to find the whole API, found ${routes.length} routes`);

  const open: string[] = [];
  for (const { method, path } of routes) {
    const key = `${method} ${path}`;
    if (publicRoutes.has(key)) continue;
    try {
      const response = await fetch(baseUrl + concretePath(path), {
        method,
        headers: { "Content-Type": "application/json" },
        body: method === "GET" || method === "HEAD" ? undefined : "{}",
        // A handler that runs without a user and crashes never answers; count that as open too.
        signal: AbortSignal.timeout(5000),
      });
      await response.arrayBuffer();
      if (response.status !== 401) open.push(`${key} -> ${response.status}`);
    } catch {
      open.push(`${key} -> no response`);
    }
  }

  assert.deepEqual(open, [], `Routes that answered without credentials. Protect them, or list them as public with a reason:\n${open.join("\n")}`);
});

test("every route listed as public still exists", () => {
  const registered = new Set(registeredRoutes().map(({ method, path }) => `${method} ${path}`));
  const stale = [...publicRoutes].filter((key) => !registered.has(key));
  assert.deepEqual(stale, [], `Listed as public but not registered (remove them): ${stale.join(", ")}`);
});

/** Admin-only prefixes: a signed-in user who is not a platform admin must be refused. */
const adminOnly = (method: string, path: string) =>
  path.startsWith("/api/platform/") || (method === "GET" && path === "/api/personalization/analytics");

test("a signed-in user who is not a platform admin is refused on every admin route", async () => {
  const email = `route-sweep-${Date.now()}@example.com`;
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fullName: "Route Sweep", email, password: "SweepPassw0rd!x", userType: "visitor" }),
  });
  const body = await signup.json();
  assert.equal(signup.status, 201, JSON.stringify(body));
  try {
    const wrong: string[] = [];
    let checked = 0;
    for (const { method, path } of registeredRoutes().filter((route) => adminOnly(route.method, route.path))) {
      checked += 1;
      try {
        const response = await fetch(baseUrl + concretePath(path), {
          method,
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${body.token}` },
          body: method === "GET" || method === "HEAD" ? undefined : "{}",
          signal: AbortSignal.timeout(5000),
        });
        await response.arrayBuffer();
        if (response.status !== 403) wrong.push(`${method} ${path} -> ${response.status}`);
      } catch {
        wrong.push(`${method} ${path} -> no response`);
      }
    }
    assert.ok(checked > 20, `expected to check the admin API, only found ${checked} routes`);
    assert.deepEqual(wrong, [], `Admin routes that did not answer 403 to an ordinary user:\n${wrong.join("\n")}`);
  } finally {
    await prisma.user.deleteMany({ where: { email } });
  }
});
