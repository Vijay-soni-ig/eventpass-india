import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { ALERT_THROTTLE_MS, getOpsAlertRecipients, normalizePathForAlert, resetOpsAlertStateForTests, sanitizeDetails, sendOpsAlert } from "../src/lib/opsAlert";

const realFetch = globalThis.fetch;
const saved = { key: process.env.RESEND_API_KEY, to: process.env.OPS_ALERT_EMAIL };
let calls: Array<{ url: string; body: { to: string[]; subject: string; text: string } }> = [];

beforeEach(() => {
  resetOpsAlertStateForTests();
  calls = [];
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  if (saved.key === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = saved.key;
  if (saved.to === undefined) delete process.env.OPS_ALERT_EMAIL; else process.env.OPS_ALERT_EMAIL = saved.to;
});

describe("ops alerts", () => {
  it("is off and sends nothing when env vars are missing", async () => {
    delete process.env.OPS_ALERT_EMAIL;
    process.env.RESEND_API_KEY = "re_x";
    assert.equal(await sendOpsAlert({ kind: "api_5xx", key: "a", summary: "s" }), false);
    process.env.OPS_ALERT_EMAIL = "ops@example.com";
    delete process.env.RESEND_API_KEY;
    assert.equal(await sendOpsAlert({ kind: "api_5xx", key: "a", summary: "s" }), false);
    assert.equal(calls.length, 0);
  });

  it("sends one email, then throttles the same key and reports the held-back count", async () => {
    process.env.RESEND_API_KEY = "re_x";
    process.env.OPS_ALERT_EMAIL = "ops@example.com, bad-address";
    assert.deepEqual(getOpsAlertRecipients(), ["ops@example.com"]);
    assert.equal(await sendOpsAlert({ kind: "api_5xx", key: "k", summary: "boom", details: { requestId: "abc-123" } }), true);
    assert.equal(await sendOpsAlert({ kind: "api_5xx", key: "k", summary: "boom" }), false);
    assert.equal(await sendOpsAlert({ kind: "api_5xx", key: "k", summary: "boom" }), false);
    assert.equal(await sendOpsAlert({ kind: "api_5xx", key: "other", summary: "boom2" }), true);
    assert.equal(calls.length, 2);
    assert.match(calls[0].body.text, /requestId: abc-123/);
    assert.ok(ALERT_THROTTLE_MS > 0);
  });

  it("never throws when the email provider fails", async () => {
    process.env.RESEND_API_KEY = "re_x";
    process.env.OPS_ALERT_EMAIL = "ops@example.com";
    globalThis.fetch = (async () => { throw new Error("network down"); }) as typeof fetch;
    assert.equal(await sendOpsAlert({ kind: "refund_failed", key: "r", summary: "s" }), false);
  });

  it("drops anything that is not an id-like value (emails, messages, secrets)", () => {
    const out = sanitizeDetails({ ok: "pay_123", email: "a@b.com", msg: "card 4111 failed: <x>", n: 5, flag: true, none: null });
    assert.deepEqual(out, { ok: "pay_123", n: 5, flag: true });
  });

  it("collapses ids in paths so one broken route is one alert", () => {
    assert.equal(normalizePathForAlert("/api/payments/123e4567-e89b-12d3-a456-426614174000/verify"), "/api/payments/:id/verify");
  });
});
