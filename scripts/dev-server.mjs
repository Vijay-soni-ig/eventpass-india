#!/usr/bin/env node
// Dev-only API launcher. Picks up Razorpay TEST keys from the environment
// (GitHub Codespaces secrets are injected as env vars) and chooses the payment
// mode, then starts the API. Never commits or prints secrets.
// Refuses to run in production: production reads its own explicit env config.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const env = { ...process.env };

// Real environment variables (Codespaces secrets) win; otherwise take the payment settings from server/.env, so a
// local machine behaves like a Codespace once its test keys are saved there. Only these names are read.
const envFile = join(root, "server", ".env");
if (existsSync(envFile)) {
  for (const raw of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = raw.match(/^\s*(PAYMENT_PROVIDER|RAZORPAY_KEY_ID|RAZORPAY_KEY_SECRET|RAZORPAY_WEBHOOK_SECRET)\s*=\s*(.*?)\s*$/);
    if (m && !env[m[1]]?.trim()) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

if (env.NODE_ENV === "production") {
  console.error("scripts/dev-server.mjs is for development only. Refusing to run with NODE_ENV=production.");
  process.exit(1);
}

const keyId = env.RAZORPAY_KEY_ID?.trim();
const keySecret = env.RAZORPAY_KEY_SECRET?.trim();
const explicit = env.PAYMENT_PROVIDER?.trim().toLowerCase();
const haveKeys = Boolean(keyId && keySecret);

// Only test keys are allowed to be auto-enabled in dev.
const liveKey = keyId?.startsWith("rzp_live_");

let mode = "mock";
let note = "";
if (explicit === "mock") {
  note = "PAYMENT_PROVIDER=mock is set explicitly, so Razorpay is not used.";
} else if (haveKeys && liveKey) {
  note = "RAZORPAY_KEY_ID is a LIVE key. Live keys are never auto-enabled in development. Use a rzp_test_ key.";
} else if (haveKeys) {
  mode = "razorpay";
} else {
  note = "No RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET found, so the simulated (mock) gateway is used.";
}

let webhookSecretSource = "";
if (mode === "razorpay") {
  if (!env.RAZORPAY_WEBHOOK_SECRET?.trim()) {
    // Generate once and keep it, so the value you paste in Razorpay stays valid across restarts.
    const file = join(root, "server", ".dev-webhook-secret");
    let secret = existsSync(file) ? readFileSync(file, "utf8").trim() : "";
    if (!secret) {
      secret = randomBytes(24).toString("hex");
      writeFileSync(file, secret + "\n", { mode: 0o600 });
      try { chmodSync(file, 0o600); } catch {}
    }
    env.RAZORPAY_WEBHOOK_SECRET = secret;
    webhookSecretSource = "generated (kept in server/.dev-webhook-secret, not committed)";
  } else {
    webhookSecretSource = "from RAZORPAY_WEBHOOK_SECRET";
  }
}
env.PAYMENT_PROVIDER = mode;

const codespace = env.CODESPACE_NAME;
const domain = env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN || "app.github.dev";
const port = env.PORT || "4000";

const line = "=".repeat(64);
console.log(`\n${line}`);
console.log(`Payment mode: ${mode === "razorpay" ? "RAZORPAY (test keys)" : "MOCK (simulated)"}`);
if (note) console.log(note);
if (mode === "razorpay") {
  console.log(`Razorpay key: ${keyId}`);
  console.log(`Webhook secret: ${webhookSecretSource}`);
  if (codespace) {
    console.log("\nIn Razorpay (Test mode) > Settings > Webhooks > Add new webhook:");
    console.log(`  URL:    https://${codespace}-${port}.${domain}/api/webhooks/payments/razorpay`);
    console.log(`  Secret: ${webhookSecretSource.startsWith("generated") ? "run: cat server/.dev-webhook-secret" : "your RAZORPAY_WEBHOOK_SECRET value"}`);
    console.log("  Events: payment.captured, payment.failed, refund.processed");
    console.log("Port 4000 must be Public (Ports tab > right-click 4000 > Port Visibility > Public).");
  } else {
    console.log("\nNot in a Codespace: expose the API publicly (e.g. a tunnel) and point Razorpay at");
    console.log("  <public-url>/api/webhooks/payments/razorpay");
  }
}
console.log(`${line}\n`);

const child = spawn("npm", ["--prefix", "server", "run", "dev"], { cwd: root, env, stdio: "inherit", shell: process.platform === "win32" });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
child.on("exit", (code) => process.exit(code ?? 0));
