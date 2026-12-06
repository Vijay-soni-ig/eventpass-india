import { useEffect, useSyncExternalStore } from "react";
import { api } from "@/lib/apiClient";

// Display-only currency conversion for public prices.
//
// Everything on the platform is priced, charged and refunded in INR (Razorpay). Visitors from
// elsewhere can pick a currency to see an APPROXIMATE equivalent next to the rupee price. The
// rupee amount stays the source of truth and is always shown; nothing here touches payments.
//
// Live rates come from GET /api/public/exchange-rates (ECB reference rates, cached server-side).
// The table below is only the fallback used until they load or if the feed is unavailable; each
// value is how many rupees one unit of that currency buys.

export const RATES_AS_OF = "2026-12";

export const DISPLAY_CURRENCIES = {
  INR: { label: "Indian rupee (₹)", inrPerUnit: 1 },
  USD: { label: "US dollar ($)", inrPerUnit: 93 },
  EUR: { label: "Euro (€)", inrPerUnit: 100.4 },
  GBP: { label: "British pound (£)", inrPerUnit: 120.4 },
  AED: { label: "UAE dirham (AED)", inrPerUnit: 25.3 },
  SGD: { label: "Singapore dollar (S$)", inrPerUnit: 71.7 },
} as const;

export type DisplayCurrencyCode = keyof typeof DISPLAY_CURRENCIES;

export const DISPLAY_CURRENCY_CODES = Object.keys(DISPLAY_CURRENCIES) as DisplayCurrencyCode[];

export function isDisplayCurrency(value: unknown): value is DisplayCurrencyCode {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(DISPLAY_CURRENCIES, value);
}

/** "≈ $18.18" for a rupee amount, or null for INR, free items and unusable amounts. */
export function approximatePrice(inrAmount: number, code: DisplayCurrencyCode, inrPerUnit?: Partial<Record<DisplayCurrencyCode, number>>): string | null {
  if (code === "INR" || !Number.isFinite(inrAmount) || inrAmount <= 0) return null;
  const rate = inrPerUnit?.[code];
  const converted = inrAmount / (typeof rate === "number" && rate > 0 ? rate : DISPLAY_CURRENCIES[code].inrPerUnit);
  const formatted = new Intl.NumberFormat("en", {
    style: "currency",
    currency: code,
    maximumFractionDigits: converted < 100 ? 2 : 0,
    minimumFractionDigits: converted < 100 ? 2 : 0,
  }).format(converted);
  return `≈ ${formatted}`;
}

const STORAGE_KEY = "displayCurrency";
const listeners = new Set<() => void>();

function read(): DisplayCurrencyCode {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return isDisplayCurrency(stored) ? stored : "INR";
  } catch {
    return "INR";
  }
}

export function setDisplayCurrency(code: DisplayCurrencyCode) {
  try {
    if (code === "INR") window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, code);
  } catch {
    // Storage blocked (private mode): the choice simply won't persist.
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

export function useDisplayCurrency(): DisplayCurrencyCode {
  return useSyncExternalStore(subscribe, read, () => "INR");
}

// --- Live rates -----------------------------------------------------------------------------

export type LiveRates = { inrPerUnit: Partial<Record<DisplayCurrencyCode, number>>; asOf: string | null; live: boolean };

const FALLBACK_RATES: LiveRates = { inrPerUnit: {}, asOf: null, live: false };
const RETRY_AFTER_MS = 5 * 60 * 1000;
let rates: LiveRates = FALLBACK_RATES;
let loading = false;
let lastAttempt = 0;
const rateListeners = new Set<() => void>();

async function loadRates() {
  if (loading || rates.live || Date.now() - lastAttempt < RETRY_AFTER_MS) return;
  loading = true;
  lastAttempt = Date.now();
  try {
    const response = await api.get<{ inrPerUnit?: Record<string, unknown>; asOf?: string | null; source?: string }>("/api/public/exchange-rates");
    const inrPerUnit: LiveRates["inrPerUnit"] = {};
    for (const [code, value] of Object.entries(response.inrPerUnit ?? {})) {
      if (isDisplayCurrency(code) && typeof value === "number" && Number.isFinite(value) && value > 0) inrPerUnit[code] = value;
    }
    // Only a genuinely live (or recently live) feed replaces the built-in table.
    if (response.source !== "fallback" && Object.keys(inrPerUnit).length > 0) {
      rates = { inrPerUnit, asOf: response.asOf ?? null, live: true };
      rateListeners.forEach((listener) => listener());
    }
  } catch {
    // Keep the built-in rates; try again later.
  } finally {
    loading = false;
  }
}

function subscribeRates(listener: () => void) {
  rateListeners.add(listener);
  return () => { rateListeners.delete(listener); };
}

/** Current rates; the first time a non-INR currency is shown this loads the live feed in the background. */
export function useCurrencyRates(code: DisplayCurrencyCode): LiveRates {
  useEffect(() => {
    if (code !== "INR") void loadRates();
  }, [code]);
  return useSyncExternalStore(subscribeRates, () => rates, () => FALLBACK_RATES);
}
