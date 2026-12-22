/**
 * Operator alerts: one short email to the people who run ExhibitTix when something
 * important breaks in production (API 5xx, payment webhook problems, failed refunds,
 * background job failures).
 *
 * Off and harmless unless BOTH `OPS_ALERT_EMAIL` (comma separated) and `RESEND_API_KEY`
 * are set (and `EMAIL_FROM`, falling back to Resend's onboarding sender). It never throws,
 * never blocks the request, and never changes payment behaviour.
 *
 * Privacy: an alert carries only a kind, a fixed label, HTTP status, an error NAME, the
 * request id and record ids. Never pass error messages, stacks, emails, names, card data
 * or secrets. `sanitizeDetails` enforces this (id-like values only).
 *
 * Throttle: at most one email per key per ALERT_THROTTLE_MS, with a count of how many were
 * suppressed, so an outage cannot flood the inbox.
 */
export type OpsAlertKind = "api_5xx" | "payment_webhook" | "refund_failed" | "background_job" | "payment_dispute" | "payout";

export type OpsAlertInput = {
  kind: OpsAlertKind;
  /** Stable key for throttling, e.g. "api_5xx:POST /api/payments/:id". */
  key: string;
  /** Short fixed human summary, no user data. */
  summary: string;
  details?: Record<string, string | number | boolean | null | undefined>;
};

export const ALERT_THROTTLE_MS = 15 * 60 * 1000;
const MAX_TRACKED_KEYS = 200;
const SAFE_VALUE = /^[A-Za-z0-9_.:/\- ]{1,120}$/;

const lastSent = new Map<string, { at: number; suppressed: number }>();

export function resetOpsAlertStateForTests(): void {
  lastSent.clear();
}

export function getOpsAlertRecipients(env: NodeJS.ProcessEnv = process.env): string[] {
  if (!env.RESEND_API_KEY) return [];
  return (env.OPS_ALERT_EMAIL ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(value));
}

/** Replace UUID/numeric path segments so one broken route is one throttle key. */
export function normalizePathForAlert(path: string): string {
  return path
    .split("/")
    .map((segment) => (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segment) || /^\d+$/.test(segment) || /^c[a-z0-9]{20,}$/i.test(segment) ? ":id" : segment))
    .join("/")
    .slice(0, 120);
}

export function sanitizeDetails(details: OpsAlertInput["details"]): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(details ?? {})) {
    if (value === null || value === undefined) continue;
    if (typeof value === "number" || typeof value === "boolean") out[key] = value;
    else if (typeof value === "string" && SAFE_VALUE.test(value)) out[key] = value;
  }
  return out;
}

/** Fire and forget. Safe to call anywhere; returns true only if an email was handed to Resend. */
export async function sendOpsAlert(input: OpsAlertInput): Promise<boolean> {
  try {
    const recipients = getOpsAlertRecipients();
    if (recipients.length === 0) return false;

    const now = Date.now();
    const previous = lastSent.get(input.key);
    if (previous && now - previous.at < ALERT_THROTTLE_MS) {
      previous.suppressed += 1;
      return false;
    }
    const suppressed = previous?.suppressed ?? 0;
    if (!previous && lastSent.size >= MAX_TRACKED_KEYS) lastSent.clear();
    lastSent.set(input.key, { at: now, suppressed: 0 });

    const details = sanitizeDetails(input.details);
    const lines = [
      input.summary,
      "",
      ...Object.entries(details).map(([k, v]) => `${k}: ${v}`),
      ...(suppressed > 0 ? [`(${suppressed} similar alert(s) were held back in the last 15 minutes)`] : []),
      "",
      `Time (UTC): ${new Date(now).toISOString()}`,
      `Environment: ${process.env.NODE_ENV ?? "unknown"}`,
      "What to do: open your server logs and search for the request id above. See docs/ops/MONITORING_ALERTING.md.",
    ];

    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM || "ExhibitTix Alerts <onboarding@resend.dev>",
        to: recipients,
        subject: `[ExhibitTix ALERT] ${input.summary}`.slice(0, 150),
        text: lines.join("\n"),
      }),
    });
    if (!response.ok) console.error(JSON.stringify({ event: "ops_alert_send_failed", status: response.status }));
    return response.ok;
  } catch {
    console.error(JSON.stringify({ event: "ops_alert_send_failed", status: 0 }));
    return false;
  }
}

/**
 * A plain operator email that is not an alert: the daily "what is waiting for you" summary.
 * Same recipients and same rules as alerts (off without OPS_ALERT_EMAIL and RESEND_API_KEY, never throws).
 * The caller decides how often to send; there is no throttle here. Pass counts and labels only, never personal data.
 */
export async function sendOpsEmail(subject: string, lines: string[]): Promise<boolean> {
  try {
    const recipients = getOpsAlertRecipients();
    if (recipients.length === 0) return false;
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM || "ExhibitTix <onboarding@resend.dev>",
        to: recipients,
        subject: subject.slice(0, 150),
        text: lines.join("\n"),
      }),
    });
    if (!response.ok) console.error(JSON.stringify({ event: "ops_email_send_failed", status: response.status }));
    return response.ok;
  } catch {
    console.error(JSON.stringify({ event: "ops_email_send_failed", status: 0 }));
    return false;
  }
}
