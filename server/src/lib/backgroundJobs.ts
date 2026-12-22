/**
 * Switches for the scheduled jobs that run inside the API process (hold expiry, plan expiry, data
 * clean-up, registration reports, weekly payout requests).
 *
 * These used to run only when someone remembered to set `NAME=true`, and nothing said so when it was
 * forgotten. In production they now run unless explicitly turned off with `NAME=false`. Elsewhere
 * (development, tests, CI) they stay off unless `NAME=true`, so local runs never start timers.
 * Every one of them is safe to run on a single API instance, which is the supported setup.
 */
export function backgroundJobEnabled(name: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env[name]?.trim().toLowerCase();
  if (value === "true") return true;
  if (value === "false") return false;
  return env.NODE_ENV === "production";
}
