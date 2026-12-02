import { useEffect, useState } from "react";

/** Milliseconds left until `expiresAt` (never negative), ticking once a second. Null without a deadline. */
export function useCountdown(expiresAt: string | null | undefined): number | null {
  const deadline = expiresAt ? new Date(expiresAt).getTime() : null;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (deadline === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [deadline]);
  if (deadline === null || Number.isNaN(deadline)) return null;
  return Math.max(0, deadline - now);
}

/** 3_599_000 → "59:59"; over an hour → "1:00:00". */
export function formatCountdown(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}
