import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { app } from "../src/app";
import { FALLBACK_INR_PER_UNIT, getExchangeRates, parseProviderRates, resetExchangeRatesForTests } from "../src/lib/exchangeRates";

after(async () => {
  await prisma.$disconnect();
});

const realFetch = globalThis.fetch;
let providerCalls = 0;
let providerBehaviour: "ok" | "fail" | "garbage" | "absurd" = "ok";

// Only the exchange-rate provider is faked; local test-server requests go through untouched.
globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.includes("frankfurter")) return realFetch(input, init);
  providerCalls += 1;
  if (providerBehaviour === "fail") throw new Error("network down");
  if (providerBehaviour === "garbage") return new Response("<html>", { status: 200 });
  const usd = providerBehaviour === "absurd" ? 0.5 : 0.010755;
  return Response.json({ base: "INR", date: "2026-12-04", rates: { USD: usd, EUR: 0.0099572, GBP: 0.0083056, SGD: 0.013942 } });
}) as typeof fetch;

beforeEach(() => {
  resetExchangeRatesForTests();
  providerCalls = 0;
  providerBehaviour = "ok";
});

test("parseProviderRates converts to rupees per unit, derives AED from the USD peg and rejects bad payloads", () => {
  const parsed = parseProviderRates({ date: "2026-12-04", rates: { USD: 0.010755, EUR: 0.0099572, GBP: 0.0083056, SGD: 0.013942 } });
  assert.ok(parsed);
  assert.ok(Math.abs(parsed.inrPerUnit.USD - 92.98) < 0.1);
  assert.ok(Math.abs(parsed.inrPerUnit.AED - parsed.inrPerUnit.USD / 3.6725) < 0.01);
  assert.equal(parsed.asOf, "2026-12-04");
  assert.equal(parseProviderRates(null), null);
  assert.equal(parseProviderRates({ date: "yesterday", rates: {} }), null);
  assert.equal(parseProviderRates({ date: "2026-12-04", rates: { USD: -1, EUR: 1, GBP: 1, SGD: 1 } }), null);
  assert.equal(parseProviderRates({ date: "2026-12-04", rates: { USD: 0.5, EUR: 0.0099572, GBP: 0.0083056, SGD: 0.013942 } }), null, "an absurd rate is a bad feed");
});

test("rates are fetched once, cached, served stale on outage, and fall back to the built-in table", async () => {
  const t0 = 1_800_000_000_000;
  const first = await getExchangeRates(t0);
  assert.equal(first.source, "live");
  assert.equal(first.asOf, "2026-12-04");
  await getExchangeRates(t0 + 60_000);
  assert.equal(providerCalls, 1, "fresh cache is reused");

  providerBehaviour = "fail";
  const stale = await getExchangeRates(t0 + 13 * 3600_000);
  assert.equal(stale.source, "stale");
  assert.deepEqual(stale.inrPerUnit, first.inrPerUnit);
  const callsAfterOutage = providerCalls;
  await getExchangeRates(t0 + 13 * 3600_000 + 60_000);
  assert.equal(providerCalls, callsAfterOutage, "a dead provider is backed off, not hit on every request");

  const expired = await getExchangeRates(t0 + 8 * 24 * 3600_000);
  assert.equal(expired.source, "fallback");
  assert.deepEqual(expired.inrPerUnit, FALLBACK_INR_PER_UNIT);
  assert.equal(expired.asOf, null);

  resetExchangeRatesForTests();
  providerBehaviour = "garbage";
  assert.equal((await getExchangeRates(t0)).source, "fallback");
  resetExchangeRatesForTests();
  providerBehaviour = "absurd";
  assert.equal((await getExchangeRates(t0)).source, "fallback");
});

test("public endpoint serves rates anonymously and stays up when the provider is down", async () => {
  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://localhost:${address.port}`;
  try {
    const ok = await realFetch(`${baseUrl}/api/public/exchange-rates`);
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get("cache-control") ?? "", /max-age/);
    const body = await ok.json() as { base: string; source: string; inrPerUnit: Record<string, number> };
    assert.equal(body.base, "INR");
    assert.equal(body.source, "live");
    assert.deepEqual(Object.keys(body.inrPerUnit).sort(), ["AED", "EUR", "GBP", "SGD", "USD"]);

    resetExchangeRatesForTests();
    providerBehaviour = "fail";
    const down = await realFetch(`${baseUrl}/api/public/exchange-rates`);
    assert.equal(down.status, 200);
    assert.equal(((await down.json()) as { source: string }).source, "fallback");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
