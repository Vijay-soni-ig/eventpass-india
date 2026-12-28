import { defineConfig } from "@playwright/test";

/** The browser part of the server start-up check: a started server with its own HTTPS addresses (scripts/server-check). */
export default defineConfig({
  testDir: ".",
  testMatch: ["scripts/server-check/*.spec.ts", "e2e/full-journey.spec.ts"],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  forbidOnly: true,
  retries: 1,
  workers: 1,
  use: {
    baseURL: process.env.E2E_SITE_URL ?? "https://app.localhost",
    // The addresses have certificates of the server's own authority, which the browser does not know.
    ignoreHTTPSErrors: true,
    permissions: ["camera"],
    launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
    // Without this one missing field waits for the whole test, minutes at a time.
    actionTimeout: 20_000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
