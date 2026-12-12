import { createPublicKey, type JsonWebKey } from "node:crypto";
import jwt from "jsonwebtoken";

/**
 * Verifies the signed ID token Google's "Sign in with Google" button hands the browser.
 * The checks are the ones Google documents: RS256 signature against Google's published
 * keys, issuer, audience (our own client id), expiry. No client secret is involved.
 */

const GOOGLE_CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_ISSUERS: [string, ...string[]] = ["https://accounts.google.com", "accounts.google.com"];
const KEY_CACHE_FALLBACK_MS = 60 * 60 * 1000;

export interface GoogleProfile {
  /** Google's permanent account id. Never changes, unlike the email. */
  subject: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
}

export class GoogleTokenError extends Error {}

type Jwk = JsonWebKey & { kid?: string };
type KeyFetcher = () => Promise<{ keys: Jwk[]; maxAgeMs: number }>;

async function fetchGoogleKeys(): Promise<{ keys: Jwk[]; maxAgeMs: number }> {
  const response = await fetch(GOOGLE_CERTS_URL, { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new GoogleTokenError(`Google keys request failed (${response.status})`);
  const body = (await response.json()) as { keys?: Jwk[] };
  const maxAge = /max-age=(\d+)/.exec(response.headers.get("cache-control") ?? "")?.[1];
  return { keys: body.keys ?? [], maxAgeMs: maxAge ? Number(maxAge) * 1000 : KEY_CACHE_FALLBACK_MS };
}

let keyFetcher: KeyFetcher = fetchGoogleKeys;
let cache: { keys: Jwk[]; expiresAt: number } | null = null;

/** Tests swap the network call for their own keys. */
export function setGoogleKeyFetcherForTests(fetcher: KeyFetcher | null): void {
  keyFetcher = fetcher ?? fetchGoogleKeys;
  cache = null;
}

async function findKey(kid: string): Promise<Jwk | undefined> {
  if (cache && cache.expiresAt > Date.now()) {
    const hit = cache.keys.find((key) => key.kid === kid);
    if (hit) return hit;
  }
  // Unknown key id or expired cache: Google rotates keys, so ask again.
  const fresh = await keyFetcher();
  cache = { keys: fresh.keys, expiresAt: Date.now() + fresh.maxAgeMs };
  return fresh.keys.find((key) => key.kid === kid);
}

/** The Google OAuth client id the site is configured with, or null when Google sign-in is off. */
export function getGoogleClientId(): string | null {
  return process.env.GOOGLE_CLIENT_ID?.trim() || null;
}

export async function verifyGoogleIdToken(idToken: string, clientId: string): Promise<GoogleProfile> {
  const decoded = jwt.decode(idToken, { complete: true });
  if (!decoded || typeof decoded === "string" || decoded.header.alg !== "RS256" || !decoded.header.kid) {
    throw new GoogleTokenError("Not a Google ID token");
  }
  const jwk = await findKey(decoded.header.kid);
  if (!jwk) throw new GoogleTokenError("Unknown signing key");

  let claims: jwt.JwtPayload;
  try {
    const key = createPublicKey({ key: jwk, format: "jwk" });
    const verified = jwt.verify(idToken, key, { algorithms: ["RS256"], audience: clientId, issuer: GOOGLE_ISSUERS });
    if (typeof verified === "string") throw new GoogleTokenError("Unexpected token payload");
    claims = verified;
  } catch (error) {
    if (error instanceof GoogleTokenError) throw error;
    throw new GoogleTokenError(error instanceof Error ? error.message : "Invalid token");
  }

  const { sub, email, email_verified: emailVerified, name } = claims as Record<string, unknown>;
  if (typeof sub !== "string" || !sub || typeof email !== "string" || !email) {
    throw new GoogleTokenError("Token has no account id or email");
  }
  return {
    subject: sub,
    email: email.trim().toLowerCase(),
    emailVerified: emailVerified === true || emailVerified === "true",
    name: typeof name === "string" && name.trim() ? name.trim() : null,
  };
}
