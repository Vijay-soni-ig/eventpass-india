#!/usr/bin/env node
// Writes the settings file for the server start-up check: the values a person would fill in on a real server, with random
// secrets, stand-in outside accounts, and addresses that only exist on the machine running the check.
// Usage: node scripts/server-check/make-env.mjs <staging|production> <outFile>
import crypto from "node:crypto";
import fs from "node:fs";

const [setup, out] = process.argv.slice(2);
if (!["staging", "production"].includes(setup) || !out) {
  console.error("Usage: node scripts/server-check/make-env.mjs <staging|production> <outFile>");
  process.exit(2);
}

const secret = () => crypto.randomBytes(32).toString("base64");
const word = (bytes = 12) => crypto.randomBytes(bytes).toString("hex");
const postgresPassword = word(24);
const site = "https://app.localhost";
const api = "https://api.localhost";

// Start from the example file, so that a setting missing from it fails here and not on somebody's server.
const example = fs.readFileSync(`.env.${setup}.example`, "utf8");
const values = {
  DATABASE_URL: `postgresql://exhibittix:${postgresPassword}@postgres:5432/exhibittix`,
  POSTGRES_PASSWORD: postgresPassword,
  CORS_ORIGINS: site,
  JWT_SECRET: secret(),
  TICKET_QR_SECRET: secret(),
  TWO_FACTOR_ENCRYPTION_KEY: secret(),
  PAYMENT_CREDENTIALS_KEY: secret(),
  CLAMD_HOST: "clamav",
  STORAGE_S3_REGION: "us-east-1",
  STORAGE_S3_BUCKET: "server-check",
  STORAGE_S3_ACCESS_KEY_ID: word(10),
  STORAGE_S3_SECRET_ACCESS_KEY: word(20),
  STORAGE_S3_ENDPOINT: "http://bucket:9000",
  // Not a real key, and compose.extra.yml keeps the containers from reaching the email service at all.
  RESEND_API_KEY: word(),
  EMAIL_FROM: "ExhibitTix <notifications@example.com>",
  NOTIFICATION_DISPATCHER_ENABLED: "true",
  NOTIFICATION_DISPATCHER_INTERVAL_MS: "3000",
  PAYMENT_PROVIDER: "razorpay",
  RAZORPAY_KEY_ID: `rzp_${setup === "production" ? "live" : "test"}_${word(7)}`,
  RAZORPAY_KEY_SECRET: word(),
  RAZORPAY_WEBHOOK_SECRET: word(),
  ...(setup === "staging"
    ? {
        STAGING_FRONTEND_HOST: "app.localhost",
        STAGING_API_HOST: "api.localhost",
        STAGING_FRONTEND_URL: site,
        STAGING_API_URL: api,
      }
    : {
        FRONTEND_HOST: "app.localhost",
        API_HOST: "api.localhost",
        APP_BASE_URL: site,
        SITE_URL: site,
        VITE_API_URL: api,
        PUBLIC_API_BASE_URL: api,
      }),
};

const used = new Set();
const lines = example.split(/\r?\n/).map((line) => {
  const name = /^([A-Z0-9_]+)=/.exec(line)?.[1];
  if (!name || !(name in values)) return line;
  used.add(name);
  return `${name}=${values[name]}`;
});
for (const [name, value] of Object.entries(values)) if (!used.has(name)) lines.push(`${name}=${value}`);
fs.writeFileSync(out, `${lines.join("\n")}\n`, { mode: 0o600 });
console.log(`Wrote ${out} for the ${setup} setup.`);
