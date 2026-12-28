// How many failed sign-ins one IP may make for one account per 15 minutes, and, counted apart, how many sign-ups and requests for an
// email (a code, a password reset). Correct sign-ins are not counted here, only by SIGN_IN_CEILING below.
//
// The default (20) is a security control and is what production always uses. Browser E2E
// drives many specs from one IP and raises its non-production cap with AUTH_RATE_LIMIT_MAX.
// Backend integration tests that need many signup fixtures should use the test-only
// X-Test-Rate-Limit-Key to isolate fixture buckets without changing the shared default.
// AUTH_RATE_LIMIT_MAX can only RAISE the limit (never below the default), is capped, and is
// ignored entirely when NODE_ENV=production, so a stray value cannot weaken production protection.
export const DEFAULT_AUTH_ATTEMPT_LIMIT = 20;
export const MAX_AUTH_ATTEMPT_LIMIT_OVERRIDE = 10_000;

export function resolveAuthAttemptLimit(env: Record<string, string | undefined> = process.env): number {
  if (env.NODE_ENV === "production") return DEFAULT_AUTH_ATTEMPT_LIMIT;
  const raw = env.AUTH_RATE_LIMIT_MAX?.trim();
  if (!raw || !/^\d+$/.test(raw)) return DEFAULT_AUTH_ATTEMPT_LIMIT;
  const requested = Number(raw);
  if (requested < DEFAULT_AUTH_ATTEMPT_LIMIT) return DEFAULT_AUTH_ATTEMPT_LIMIT;
  return Math.min(requested, MAX_AUTH_ATTEMPT_LIMIT_OVERRIDE);
}

/**
 * How many failed attempts one IP may make in the same window for all accounts together. The limit above is for one
 * account: a venue's Wi-Fi is one IP, and one visitor who keeps mistyping must not stop the staff at the door from signing in.
 */
export const FAILED_ATTEMPTS_PER_ADDRESS = 100;

export function resolveAddressAttemptLimit(env: Record<string, string | undefined> = process.env): number {
  return Math.max(FAILED_ATTEMPTS_PER_ADDRESS, resolveAuthAttemptLimit(env));
}

/**
 * Every sign-in from one IP in the same window, right or wrong. Enough for a venue full of visitors on one Wi-Fi, while a
 * script with one working account still cannot keep the server busy checking passwords.
 */
export const SIGN_IN_CEILING = 600;

export function resolveSignInCeiling(env: Record<string, string | undefined> = process.env): number {
  return Math.max(SIGN_IN_CEILING, resolveAuthAttemptLimit(env));
}
