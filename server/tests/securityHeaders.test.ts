import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { once } from "node:events";

process.env.NODE_ENV = "test";
process.env.CORS_ORIGINS = "https://app.example.com";

test("production nginx security policy includes required browser protections", () => {
  const nginx = fs.readFileSync(path.join(process.cwd(), "..", "nginx.conf"), "utf8");
  const headers = fs.readFileSync(path.join(process.cwd(), "..", "nginx-security-headers.conf"), "utf8");

  assert.match(nginx, /include \/etc\/nginx\/nginx-security-headers\.conf;/g);
  assert.match(headers, /X-Content-Type-Options\s+"nosniff"/);
  assert.match(headers, /X-Frame-Options\s+"DENY"/);
  // Our address only, never the page or its token. Google's sign-in button refuses "no-referrer".
  assert.match(headers, /Referrer-Policy\s+"strict-origin"/);
  assert.match(headers, /Permissions-Policy/);
  assert.match(headers, /Cross-Origin-Opener-Policy\s+"same-origin-allow-popups"/);
  assert.match(headers, /Cross-Origin-Resource-Policy\s+"same-origin"/);
  assert.match(headers, /X-Permitted-Cross-Domain-Policies\s+"none"/);
  assert.match(headers, /Strict-Transport-Security\s+"max-age=31536000; includeSubDomains"/);
  assert.match(headers, /Content-Security-Policy/);
  assert.match(headers, /default-src 'self'/);
  assert.match(headers, /object-src 'none'/);
  assert.match(headers, /frame-ancestors 'none'/);
  assert.match(headers, /script-src 'self'/);
  // The in-browser text reader (WebAssembly) needs this, and nothing broader than it.
  // Sign in with Google adds exactly its one script file, its button frame and its button stylesheet.
  // The Google tag (analytics) adds exactly its one script host.
  assert.match(headers, /script-src 'self' 'wasm-unsafe-eval' https:\/\/accounts\.google\.com\/gsi\/client https:\/\/www\.googletagmanager\.com https:\/\/checkout\.razorpay\.com;/);
  // Razorpay opens its payment window in a frame; blob: frames show and print PDFs the page itself downloaded.
  assert.match(headers, /frame-src blob: https:\/\/accounts\.google\.com\/gsi\/ https:\/\/api\.razorpay\.com https:\/\/checkout\.razorpay\.com;/);
  // Tickets and visitors are scanned with the camera, by our own pages only.
  assert.match(headers, /Permissions-Policy\s+"camera=\(self\), microphone=\(\), geolocation=\(\)"/);
  assert.match(headers, /style-src 'self' 'unsafe-inline' https:\/\/accounts\.google\.com\/gsi\/style;/);
  assert.doesNotMatch(headers, /'unsafe-eval'/);
  // nginx does not start when an included file is missing from its image.
  const dockerfile = fs.readFileSync(path.join(process.cwd(), "..", "Dockerfile"), "utf8");
  assert.match(dockerfile, /COPY nginx-security-headers\.conf \/etc\/nginx\/nginx-security-headers\.conf/);
});

test("API security middleware emits browser protections and request IDs", async () => {
  const { app } = await import("../src/app");
  const server = app.listen(0);
  await once(server, "listening");

  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const response = await fetch(`http://127.0.0.1:${address.port}/api/health`);

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("x-frame-options"), "DENY");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    assert.equal(response.headers.get("permissions-policy"), "camera=(), microphone=(), geolocation=()");
    assert.equal(response.headers.get("content-security-policy"), "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    assert.match(response.headers.get("x-request-id") ?? "", /^[0-9a-f-]{36}$/i);
  } finally {
    server.close();
  }
});

test("API CORS does not reflect an origin outside the explicit allowlist", async () => {
  const { app } = await import("../src/app");
  const server = app.listen(0);
  await once(server, "listening");

  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const response = await fetch(`http://127.0.0.1:${address.port}/api/health`, {
      headers: { Origin: "https://attacker.example.com" },
    });

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), null);
  } finally {
    server.close();
  }
});

test("API CORS permits an origin explicitly present in the allowlist", async () => {
  const { app } = await import("../src/app");
  const server = app.listen(0);
  await once(server, "listening");

  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const response = await fetch(`http://127.0.0.1:${address.port}/api/health`, {
      headers: { Origin: "https://app.example.com" },
    });

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), "https://app.example.com");
  } finally {
    server.close();
  }
});
