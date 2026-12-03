import { test } from "node:test";
import assert from "node:assert/strict";
import { assertStartupConfig, checkStartupConfig, validateAppBaseUrl } from "../src/lib/startupConfig";

test("APP_BASE_URL: required in production/staging, must be public https in production", () => {
  assert.match(validateAppBaseUrl(undefined, "production") ?? "", /not set/);
  assert.match(validateAppBaseUrl("  ", "staging") ?? "", /not set/);
  assert.match(validateAppBaseUrl("http://localhost:5173", "production") ?? "", /localhost/);
  assert.match(validateAppBaseUrl("http://127.0.0.1:8080", "staging") ?? "", /127\.0\.0\.1/);
  assert.match(validateAppBaseUrl("http://app.example.com", "production") ?? "", /https/);
  assert.match(validateAppBaseUrl("not a url", "production") ?? "", /not a valid URL/);
  assert.equal(validateAppBaseUrl("https://www.exhibittix.com", "production"), null);
  assert.equal(validateAppBaseUrl("https://staging.example.com", "staging"), null);
});

test("APP_BASE_URL: development stays permissive", () => {
  assert.equal(validateAppBaseUrl(undefined, "development"), null);
  assert.equal(validateAppBaseUrl("http://localhost:5173", "development"), null);
  assert.equal(validateAppBaseUrl(undefined, "test"), null);
});

const VALID_PAYMENT_KEY = Buffer.alloc(32, 7).toString("base64");

test("organizer payment credentials key: missing is a warning, malformed is a startup error", () => {
  const base = { NODE_ENV: "production", APP_BASE_URL: "https://www.exhibittix.com", RESEND_API_KEY: "k", EMAIL_FROM: "a@b.co" };
  const missing = checkStartupConfig(base);
  assert.deepEqual(missing.errors, []);
  assert.equal(missing.warnings.length, 1);
  assert.match(missing.warnings[0], /PAYMENT_CREDENTIALS_KEY/);
  assert.match(checkStartupConfig({ ...base, PAYMENT_CREDENTIALS_KEY: "short" }).errors[0], /PAYMENT_CREDENTIALS_KEY must be 32/);
  assert.deepEqual(checkStartupConfig({ ...base, PAYMENT_CREDENTIALS_KEY: VALID_PAYMENT_KEY }), { errors: [], warnings: [] });
});

test("missing email provider is a warning, not a startup failure", () => {
  const result = checkStartupConfig({ NODE_ENV: "production", APP_BASE_URL: "https://www.exhibittix.com", PAYMENT_CREDENTIALS_KEY: VALID_PAYMENT_KEY });
  assert.deepEqual(result.errors, []);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /RESEND_API_KEY/);
  assert.deepEqual(
    checkStartupConfig({ NODE_ENV: "production", APP_BASE_URL: "https://www.exhibittix.com", RESEND_API_KEY: "k", EMAIL_FROM: "ExhibitTix <no-reply@exhibittix.com>", PAYMENT_CREDENTIALS_KEY: VALID_PAYMENT_KEY }),
    { errors: [], warnings: [] },
  );
});

test("assertStartupConfig throws in production on a bad config and only logs elsewhere", () => {
  assert.throws(() => assertStartupConfig({ NODE_ENV: "production", APP_BASE_URL: "http://localhost:5173" }), /Invalid configuration/);
  assert.doesNotThrow(() => assertStartupConfig({ NODE_ENV: "production", APP_BASE_URL: "https://www.exhibittix.com", RESEND_API_KEY: "k", EMAIL_FROM: "a@b.co" }));
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.doesNotThrow(() => assertStartupConfig({ NODE_ENV: "staging", APP_BASE_URL: "http://localhost:5173" }));
  } finally {
    console.warn = warn;
  }
});
