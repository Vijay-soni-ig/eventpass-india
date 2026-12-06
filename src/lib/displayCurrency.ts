import { useSyncExternalStore } from "react";

// Display-only currency conversion for public prices.
//
// Everything on the platform is priced, charged and refunded in INR (Razorpay). Visitors from
// elsewhere can pick a currency to see an APPROXIMATE equivalent next to the rupee price. The
// rupee amount stays the source of truth and is always shown; nothing here touches payments.
//
// RATES ARE INDICATIVE AND STATIC. Update them periodically (or replace this table with a daily
// feed): each value is how many rupees one unit of that currency buys.

export const RATES_AS_OF = "2026-06";

export const DISPLAY_CURRENCIES = {
  INR: { label: "Indian rupee (₹)", inrPerUnit: 1 },
  USD: { label: "US dollar ($)", inrPerUnit: 88 },
  EUR: { label: "Euro (€)", inrPerUnit: 102 },
  GBP: { label: "British pound (£)", inrPerUnit: 118 },
  AED: { label: "UAE dirham (AED)", inrPerUnit: 24 },
  SGD: { label: "Singapore dollar (S$)", inrPerUnit: 68 },
} as const;

export type DisplayCurrencyCode = keyof typeof DISPLAY_CURRENCIES;

export const DISPLAY_CURRENCY_CODES = Object.keys(DISPLAY_CURRENCIES) as DisplayCurrencyCode[];

export function isDisplayCurrency(value: unknown): value is DisplayCurrencyCode {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(DISPLAY_CURRENCIES, value);
}

/** "≈ $18.18" for a rupee amount, or null for INR, free items and unusable amounts. */
export function approximatePrice(inrAmount: number, code: DisplayCurrencyCode): string | null {
  if (code === "INR" || !Number.isFinite(inrAmount) || inrAmount <= 0) return null;
  const converted = inrAmount / DISPLAY_CURRENCIES[code].inrPerUnit;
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
