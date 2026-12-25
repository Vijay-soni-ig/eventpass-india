import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { DEFAULT_PUBLIC_REQUEST_LIMIT, MAX_PUBLIC_REQUEST_LIMIT_OVERRIDE, resolvePublicRequestLimit } from "../src/lib/publicRateLimitConfig";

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
