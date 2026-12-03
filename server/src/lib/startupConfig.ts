/**
 * Production configuration the API cannot work correctly without. These are checked
 * at boot so a mis-configured deployment fails loudly instead of quietly sending
 * password-reset / invite emails with localhost links, or not sending them at all.
 */
export interface StartupConfigResult {
  errors: string[];
  warnings: string[];
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "::1", "[::1]"]);

export function validateAppBaseUrl(raw: string | undefined, nodeEnv: string | undefined): string | null {
  const isDeployed = nodeEnv === "production" || nodeEnv === "staging";
  if (!raw?.trim()) {
    return isDeployed ? "APP_BASE_URL is not set. Password-reset and team-invite emails would link to http://localhost:5173." : null;
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return `APP_BASE_URL "${raw}" is not a valid URL.`;
  }
  if (!isDeployed) return null;
  if (LOCAL_HOSTS.has(url.hostname)) return `APP_BASE_URL points at ${url.hostname}; set it to the public URL of the web app.`;
  if (nodeEnv === "production" && url.protocol !== "https:") return `APP_BASE_URL must use https in production (got ${url.protocol}).`;
  return null;
}

export function checkStartupConfig(env: NodeJS.ProcessEnv = process.env): StartupConfigResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const baseUrlProblem = validateAppBaseUrl(env.APP_BASE_URL, env.NODE_ENV);
  if (baseUrlProblem) errors.push(baseUrlProblem);

  const isDeployed = env.NODE_ENV === "production" || env.NODE_ENV === "staging";
  if (isDeployed && (!env.RESEND_API_KEY?.trim() || !env.EMAIL_FROM?.trim())) {
    // Not fatal (the platform still serves traffic) but users cannot reset passwords by email.
    warnings.push("RESEND_API_KEY / EMAIL_FROM are not set: password-reset and other emails will NOT be delivered.");
  }
  if (env.NODE_ENV === "production") {
    const key = env.PAYMENT_CREDENTIALS_KEY?.trim();
    if (!key) {
      warnings.push("PAYMENT_CREDENTIALS_KEY is not set: organizers cannot connect their own Razorpay accounts, so paid checkout is unavailable.");
    } else if (Buffer.from(key, "base64").length !== 32) {
      errors.push("PAYMENT_CREDENTIALS_KEY must be 32 random bytes, base64-encoded (for example: openssl rand -base64 32).");
    }
  }
  return { errors, warnings };
}

/** Throws in production, logs elsewhere. Call once at boot. */
export function assertStartupConfig(env: NodeJS.ProcessEnv = process.env): void {
  const { errors, warnings } = checkStartupConfig(env);
  for (const warning of warnings) console.warn(`[startup] ${warning}`);
  if (errors.length === 0) return;
  const message = `Invalid configuration:\n - ${errors.join("\n - ")}`;
  if (env.NODE_ENV === "production") throw new Error(message);
  console.warn(`[startup] ${message}`);
}
