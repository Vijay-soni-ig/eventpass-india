import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { AddressInfo } from "node:net";
import express from "express";
import { DEFAULT_PUBLIC_REQUEST_LIMIT, EVENT_PAGE_REQUEST_LIMIT, MAX_PUBLIC_REQUEST_LIMIT_OVERRIDE, resolveEventPageRequestLimit, resolvePublicRequestLimit } from "../src/lib/publicRateLimitConfig";
import { eventListRateLimit } from "../src/middleware/rateLimit";

test("public reads default to 300 per window", () => {
  assert.equal(DEFAULT_PUBLIC_REQUEST_LIMIT, 300);
  assert.equal(resolvePublicRequestLimit({}), 300);
  assert.equal(resolvePublicRequestLimit({ PUBLIC_RATE_LIMIT_MAX: " " }), 300);
});

test("a non-production environment can raise it, never lower it, up to the cap", () => {
  assert.equal(resolvePublicRequestLimit({ PUBLIC_RATE_LIMIT_MAX: "20000" }), 20000);
  assert.equal(resolvePublicRequestLimit({ NODE_ENV: "test", PUBLIC_RATE_LIMIT_MAX: " 5000 " }), 5000);
  assert.equal(resolvePublicRequestLimit({ PUBLIC_RATE_LIMIT_MAX: "50" }), 300);
  assert.equal(resolvePublicRequestLimit({ PUBLIC_RATE_LIMIT_MAX: "999999999" }), MAX_PUBLIC_REQUEST_LIMIT_OVERRIDE);
  for (const value of ["abc", "-1", "1e6", "500x", "2.5"]) assert.equal(resolvePublicRequestLimit({ PUBLIC_RATE_LIMIT_MAX: value }), 300, value);
});

test("production ignores the override", () => {
  assert.equal(resolvePublicRequestLimit({ NODE_ENV: "production", PUBLIC_RATE_LIMIT_MAX: "20000" }), 300);
});

test("both public limiters really use it", () => {
  const source = fs.readFileSync(path.resolve(__dirname, "..", "src", "middleware", "rateLimit.ts"), "utf8");
  for (const name of ["publicReadRateLimit", "publicSearchRateLimit"]) {
    assert.match(source, new RegExp(`export const ${name} = rateLimit\\(\\{\\s*windowMs: 5 \\* 60 \\* 1000,\\s*limit: resolvePublicRequestLimit\\(\\),`), name);
  }
});

test("one venue's address can open the event page far more often than it can search", () => {
  assert.equal(resolveEventPageRequestLimit({ NODE_ENV: "production" }), EVENT_PAGE_REQUEST_LIMIT);
  assert.equal(resolveEventPageRequestLimit({ NODE_ENV: "production", PUBLIC_RATE_LIMIT_MAX: "20000" }), EVENT_PAGE_REQUEST_LIMIT);
  assert.equal(resolveEventPageRequestLimit({ PUBLIC_RATE_LIMIT_MAX: "20000" }), 20000);
  // 500 visitors at about ten reads a page.
  assert.ok(EVENT_PAGE_REQUEST_LIMIT >= 500 * 10);
});

test("what an event page reads has the event page budget; search and lists keep the small one", () => {
  const route = (file: string) => fs.readFileSync(path.resolve(__dirname, "..", "src", "routes", file), "utf8");
  const main = route("public.ts");
  const limiterOf = (source: string, url: string) => source.split(`router.get("${url}", `)[1]?.match(/^\w+/)?.[0];
  for (const url of ["/events/:id", "/exhibitions/:id", "/exhibitions/:id/exhibitors", "/exhibitions/:id/floor-plans", "/events/:id/participants", "/event-categories", "/site-contact", "/exchange-rates", "/organizers/:slug/events"]) {
    assert.equal(limiterOf(main, url), "eventPageRateLimit", url);
  }
  assert.equal(limiterOf(route("publicEventSessions.ts"), "/events/:id/sessions"), "eventPageRateLimit");
  assert.match(main, /const publicEventTicketsRateLimit = eventPageRateLimit;/);
  assert.equal(limiterOf(main, "/events/:id/seats"), "seatMapRateLimit");
  assert.equal(limiterOf(main, "/discover"), "publicSearchRateLimit");
  assert.equal(limiterOf(main, "/events"), "eventListRateLimit");
  assert.equal(limiterOf(main, "/exhibitions"), "publicReadRateLimit");
});

test("only a first short list without a search counts as suggestions", async () => {
  const app = express();
  app.get("/events", eventListRateLimit, (_req, res) => res.end());
  const server = app.listen(0);
  try {
    const { port } = server.address() as AddressInfo;
    const limitOf = async (query: string) => Number((await fetch(`http://127.0.0.1:${port}/events${query}`)).headers.get("ratelimit-limit"));
    for (const query of ["?limit=6", "?limit=4&page=1&categoryId=x", "?exhibitorEligible=true&sort=soonest&when=upcoming&limit=6"]) assert.ok((await limitOf(query)) >= EVENT_PAGE_REQUEST_LIMIT, query);
    for (const query of ["", "?limit=7", "?limit=50", "?limit=6&page=2", "?limit=6&q=expo", "?limit=6&city=Pune", "?limit=6&sort=newest", "?limit=6&limit=50"]) assert.equal(await limitOf(query), resolvePublicRequestLimit(), query);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
