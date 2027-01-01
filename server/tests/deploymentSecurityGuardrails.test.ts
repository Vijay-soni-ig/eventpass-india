import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const repoRoot = path.resolve(__dirname, "..", "..");

// Checkouts with core.autocrlf=true (Windows) turn these files into CRLF, which the
// line-anchored regexes below do not expect. Compare on LF so the result is platform-independent.
const readLf = (file: string, _encoding?: string) => fs.readFileSync(file, "utf8").split("\r\n").join("\n");

test("production Compose requires an explicit single-instance rate-limit topology", () => {
  const compose = readLf(path.join(repoRoot, "docker-compose.production.yml"), "utf8");

  assert.match(
    compose,
    /RATE_LIMIT_TOPOLOGY:\s*\$\{RATE_LIMIT_TOPOLOGY:\?RATE_LIMIT_TOPOLOGY must be explicitly set to single-instance\}/,
  );
  assert.doesNotMatch(compose, /RATE_LIMIT_TOPOLOGY:\s*\$\{RATE_LIMIT_TOPOLOGY:-single-instance\}/);
});

test("staging Compose enables malware scanning and requires a reachable ClamAV host", () => {
  const compose = readLf(path.join(repoRoot, "docker-compose.staging.yml"), "utf8");
  const exampleEnv = readLf(path.join(repoRoot, ".env.staging.example"), "utf8");

  assert.match(compose, /UPLOAD_MALWARE_SCAN_ENABLED:\s*["']true["']/);
  assert.match(compose, /CLAMD_HOST:\s*\$\{CLAMD_HOST:\?CLAMD_HOST is required/);
  assert.match(compose, /CLAMD_PORT:\s*\$\{CLAMD_PORT:-3310\}/);
  assert.match(exampleEnv, /^UPLOAD_MALWARE_SCAN_ENABLED=true$/m);
  assert.match(exampleEnv, /^CLAMD_HOST=.+$/m);
});

test("staging Compose bundles an internal-only ClamAV service matching the example CLAMD_HOST", () => {
  const compose = readLf(path.join(repoRoot, "docker-compose.staging.yml"), "utf8");
  const exampleEnv = readLf(path.join(repoRoot, ".env.staging.example"), "utf8");

  assert.match(compose, /^ {2}clamav:\n {4}image: clamav\/clamav:/m);
  assert.match(compose, /^ {2}clamav:[\s\S]*?expose:\s*\n\s*- "3310"/m);
  // Scanner must not be published on a host port.
  assert.doesNotMatch(compose, /ports:\s*\n\s*- "?3310/);
  assert.match(exampleEnv, /^CLAMD_HOST=clamav$/m);
});

test("staging public asset references use the trusted API origin when no CDN base is configured", () => {
  const compose = readLf(path.join(repoRoot, "docker-compose.staging.yml"), "utf8");

  // The staging frontend and API have different public hostnames. The S3
  // public proxy must therefore be addressed through the API hostname rather
  // than a relative URL on the frontend or an untrusted request Host header.
  assert.match(
    compose,
    /STORAGE_PUBLIC_BASE_URL:\s*\$\{STORAGE_PUBLIC_BASE_URL:-https:\/\/\$\{STAGING_API_HOST\}\/api\/storage\/public\}/,
  );
});

test("production Compose passes the payment, webhook and API-origin settings the app needs", () => {
  const compose = readLf(path.join(repoRoot, "docker-compose.production.yml"), "utf8");

  // Without the build arg the SPA would call /api on its own nginx, which does not proxy the API.
  assert.match(compose, /VITE_API_URL:\s*\$\{VITE_API_URL:\?/);
  // Organizer Razorpay keys are encrypted with this key; the API must receive it.
  assert.match(compose, /PAYMENT_CREDENTIALS_KEY:\s*\$\{PAYMENT_CREDENTIALS_KEY/);
  // Webhook URLs shown to organizers must point at the API host, not the web app.
  assert.match(compose, /PUBLIC_API_BASE_URL:\s*\$\{PUBLIC_API_BASE_URL:\?/);
});

test("the web server compresses the app's JavaScript and CSS", () => {
  const nginx = readLf(path.join(repoRoot, "nginx.conf"), "utf8");
  assert.doesNotMatch(nginx, /try_files[^;]*\$uri\//, "a page with the name of a folder of pictures (/onboarding) would answer 403");

  // The stock nginx image leaves gzip off; without this the JS bundle ships about 3x larger.
  assert.match(nginx, /^\s*gzip on;$/m);
  assert.match(nginx, /gzip_types[^;]*application\/javascript/);
  assert.match(nginx, /gzip_types[^;]*text\/css/);
});

/** The settings one service of a Compose file hands to its container. */
function settingsOf(file: string, service: string): Set<string> {
  const compose = readLf(path.join(repoRoot, file));
  const block = compose.split(new RegExp(`^ {2}${service}:\\n`, "m"))[1]?.split(/^(?: {2})?\S/m)[0] ?? "";
  return new Set([...block.matchAll(/^ {6}([A-Z][A-Z0-9_]+):/gm)].map((match) => match[1]));
}

test("a setting named in the example file reaches the API: Compose passes only what it lists", () => {
  // Used by Compose itself, the web build or the worker, never by the API.
  const elsewhere = {
    "docker-compose.production.yml": ["VITE_API_URL", "VITE_STATUS_PAGE_URL", "NOTIFICATION_DISPATCHER_ENABLED", "NOTIFICATION_DISPATCHER_INTERVAL_MS", "NOTIFICATION_EMAIL_ALLOWED_RECIPIENTS"],
    "docker-compose.staging.yml": ["STAGING_FRONTEND_HOST", "STAGING_API_HOST", "STAGING_FRONTEND_URL", "STAGING_API_URL", "POSTGRES_PASSWORD", "NOTIFICATION_DISPATCHER_ENABLED", "NOTIFICATION_DISPATCHER_INTERVAL_MS"],
  };
  for (const [file, example] of [["docker-compose.production.yml", ".env.production.example"], ["docker-compose.staging.yml", ".env.staging.example"]] as const) {
    const passed = settingsOf(file, "api");
    const named = [...readLf(path.join(repoRoot, example)).matchAll(/^([A-Z][A-Z0-9_]+)=/gm)].map((match) => match[1]);
    assert.ok(named.length > 20, example);
    assert.deepEqual(named.filter((name) => !passed.has(name) && !elsewhere[file].includes(name)), [], file);
  }
});

test("what an organizer can switch on in production can be tried on staging first", () => {
  for (const service of ["api", "notification-worker"]) {
    const staging = settingsOf("docker-compose.staging.yml", service);
    const optional = [...settingsOf("docker-compose.production.yml", service)].filter((name) => /^(ANTHROPIC|AI|WHATSAPP|SALE_LINE|STUCK_PAYMENT)_/.test(name));
    assert.ok(optional.length >= 9, service);
    assert.deepEqual(optional.filter((name) => !staging.has(name)), [], service);
  }
});

test("staging can take Razorpay test payments, links its emails to itself and stays out of search results", () => {
  const api = settingsOf("docker-compose.staging.yml", "api");
  for (const name of ["PAYMENT_CREDENTIALS_KEY", "PUBLIC_API_BASE_URL", "RAZORPAY_WEBHOOK_SECRET"]) assert.ok(api.has(name), name);
  assert.ok(settingsOf("docker-compose.staging.yml", "notification-worker").has("APP_BASE_URL"));
  assert.equal(readLf(path.join(repoRoot, "Caddyfile.staging")).match(/X-Robots-Tag "noindex, nofollow"/g)?.length, 2);
});

test("production never offers to switch on test payments", () => {
  const api = settingsOf("docker-compose.production.yml", "api");
  assert.ok(api.has("REQUIRE_ADMIN_2FA") && api.has("TWO_FACTOR_ENCRYPTION_KEY"));
  for (const name of ["ALLOW_TEST_MODE_PAYMENTS", "ALLOW_PLATFORM_COLLECTION"]) assert.equal(api.has(name), false, name);
});
