import crypto from "node:crypto";

/**
 * The wording shown next to the sign-up checkbox and stored with each subscriber. The web app shows
 * the same sentence (src/lib/newsletterConsent.ts); a test checks the two files match, so what a
 * person agreed to is always what the form said.
 */
export const NEWSLETTER_CONSENT_TEXT =
  "Email me ExhibitTix guides and product updates. I can unsubscribe at any time.";

function secret(): string {
  const value = process.env.JWT_SECRET;
  if (!value) throw new Error("JWT_SECRET is required to sign newsletter links");
  return `newsletter-unsubscribe:${value}`;
}

function sign(payload: string): string {
  return crypto.createHmac("sha256", secret()).update(payload).digest("base64url");
}

/** A link token that names one address and can do nothing else. */
export function createNewsletterToken(email: string): string {
  const payload = Buffer.from(JSON.stringify({ e: email })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function readNewsletterToken(token: string): string | null {
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const a = Buffer.from(signature);
  const b = Buffer.from(sign(payload));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { e?: unknown };
    return typeof parsed.e === "string" && parsed.e ? parsed.e : null;
  } catch {
    return null;
  }
}

export function newsletterUnsubscribeUrl(email: string): string {
  const base = (process.env.APP_BASE_URL ?? "http://localhost:5173").replace(/\/$/, "");
  return `${base}/newsletter/unsubscribe?token=${encodeURIComponent(createNewsletterToken(email))}`;
}
