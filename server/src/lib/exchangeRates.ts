// Live INR exchange rates for the display-only "approximate price" feature.
//
// Source: Frankfurter (European Central Bank reference rates, no API key). The ECB does not
// publish AED, which is pegged to the US dollar at 3.6725, so AED is derived from USD.
// Everything is cached in memory; a provider outage never breaks the endpoint: the last good
// rates are served (up to a week), then the built-in fallback table.
//
// Rates only ever label prices as approximate. Payments, refunds and invoices stay in INR.

export const SUPPORTED_CURRENCIES = ["USD", "EUR", "GBP", "AED", "SGD"] as const;
export type SupportedCurrency = (typeof SUPPORTED_CURRENCIES)[number];

/** Rupees per one unit of each currency. Used only when no live rate has ever been fetched. */
export const FALLBACK_INR_PER_UNIT: Record<SupportedCurrency, number> = {
  USD: 93,
  EUR: 100.4,
  GBP: 120.4,
  AED: 25.3,
  SGD: 71.7,
};

const AED_PER_USD = 3.6725;
const FRESH_MS = 12 * 60 * 60 * 1000;
const MAX_STALE_MS = 7 * 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 5000;
// A fetched rate more than this far from the fallback is treated as a bad feed, not a real move.
const SANITY_RATIO = 1.6;

export type RatesResponse = {
  base: "INR";
  /** Rupees per one unit of each currency. */
  inrPerUnit: Record<SupportedCurrency, number>;
  /** Date the rates were published by the provider, or null for the built-in fallback. */
  asOf: string | null;
  source: "live" | "stale" | "fallback";
};

type Cached = { inrPerUnit: Record<SupportedCurrency, number>; asOf: string; fetchedAt: number };
let cached: Cached | null = null;
let inFlight: Promise<Cached | null> | null = null;

const providerUrl = () =>
  process.env.EXCHANGE_RATES_URL?.trim() || "https://api.frankfurter.dev/v1/latest?base=INR&symbols=USD,EUR,GBP,SGD";

/** Turn the provider's "units per 1 INR" payload into rupees per unit, or null if it looks wrong. */
export function parseProviderRates(payload: unknown): Pick<Cached, "inrPerUnit" | "asOf"> | null {
  if (!payload || typeof payload !== "object") return null;
  const { rates, date } = payload as { rates?: Record<string, unknown>; date?: unknown };
  if (!rates || typeof rates !== "object" || typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;

  const unitsPerInr = (code: string) => {
    const value = rates[code];
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
  };
  const usd = unitsPerInr("USD");
  const eur = unitsPerInr("EUR");
  const gbp = unitsPerInr("GBP");
  const sgd = unitsPerInr("SGD");
  if (usd === null || eur === null || gbp === null || sgd === null) return null;

  const inrPerUnit: Record<SupportedCurrency, number> = {
    USD: 1 / usd,
    EUR: 1 / eur,
    GBP: 1 / gbp,
    SGD: 1 / sgd,
    AED: 1 / usd / AED_PER_USD,
  };
  for (const code of SUPPORTED_CURRENCIES) {
    const ratio = inrPerUnit[code] / FALLBACK_INR_PER_UNIT[code];
    if (ratio > SANITY_RATIO || ratio < 1 / SANITY_RATIO) return null;
    inrPerUnit[code] = Number(inrPerUnit[code].toFixed(4));
  }
  return { inrPerUnit, asOf: date };
}

async function fetchRates(now: number): Promise<Cached | null> {
  try {
    const response = await fetch(providerUrl(), { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { Accept: "application/json" } });
    if (!response.ok) return null;
    const parsed = parseProviderRates(await response.json());
    return parsed ? { ...parsed, fetchedAt: now } : null;
  } catch {
    return null;
  }
}

/** Current rates: fresh cache, else a live fetch, else the last good rates, else the fallback table. */
export async function getExchangeRates(now = Date.now()): Promise<RatesResponse> {
  if (cached && now - cached.fetchedAt < FRESH_MS) {
    return { base: "INR", inrPerUnit: cached.inrPerUnit, asOf: cached.asOf, source: "live" };
  }
  // Concurrent requests share one provider call.
  inFlight ??= fetchRates(now).finally(() => { inFlight = null; });
  const fresh = await inFlight;
  if (fresh) {
    cached = fresh;
    return { base: "INR", inrPerUnit: fresh.inrPerUnit, asOf: fresh.asOf, source: "live" };
  }
  if (cached && now - cached.fetchedAt < MAX_STALE_MS) {
    // Back off so a dead provider is not hit on every request.
    cached = { ...cached, fetchedAt: now - FRESH_MS + 10 * 60 * 1000 };
    return { base: "INR", inrPerUnit: cached.inrPerUnit, asOf: cached.asOf, source: "stale" };
  }
  return { base: "INR", inrPerUnit: { ...FALLBACK_INR_PER_UNIT }, asOf: null, source: "fallback" };
}

/** Test hook: forget cached rates. */
export function resetExchangeRatesForTests() {
  cached = null;
  inFlight = null;
}
