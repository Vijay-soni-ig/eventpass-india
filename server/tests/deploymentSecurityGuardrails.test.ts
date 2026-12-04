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

  // The stock nginx image leaves gzip off; without this the JS bundle ships about 3x larger.
  assert.match(nginx, /^\s*gzip on;$/m);
  assert.match(nginx, /gzip_types[^;]*application\/javascript/);
  assert.match(nginx, /gzip_types[^;]*text\/css/);
});
