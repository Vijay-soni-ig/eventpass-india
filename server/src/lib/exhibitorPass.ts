import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Exhibitor entry pass. The QR encodes only an opaque, signed reference to a paid stall booking:
 *   EXH1.<stallBookingId>.<signature>
 * It carries no business name, contact or price. Anyone who photographs the code learns nothing;
 * resolving it to a business and stall needs an organizer account with scanner access (see
 * GET /api/bookings/stalls/pass/:token). The signature stops a guessed or forged booking id
 * from ever resolving, and it is derived from the server secret so it cannot be minted by a client.
 */
const PREFIX = "EXH1";

function secret(): string {
  const value = process.env.JWT_SECRET;
  if (!value) throw new Error("JWT_SECRET is not set");
  return value;
}

function sign(stallBookingId: string): string {
  return createHmac("sha256", secret()).update(`exhibitor-pass:${stallBookingId}`).digest("base64url").slice(0, 24);
}

export function createExhibitorPassToken(stallBookingId: string): string {
  return `${PREFIX}.${stallBookingId}.${sign(stallBookingId)}`;
}

/** Returns the stall booking id when the token is well-formed and correctly signed, otherwise null. */
export function parseExhibitorPassToken(token: string): string | null {
  const parts = token.trim().split(".");
  if (parts.length !== 3 || parts[0] !== PREFIX) return null;
  const [, stallBookingId, signature] = parts;
  if (!stallBookingId || stallBookingId.length > 64 || !/^[A-Za-z0-9-]+$/.test(stallBookingId)) return null;
  const expected = Buffer.from(sign(stallBookingId));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return stallBookingId;
}
