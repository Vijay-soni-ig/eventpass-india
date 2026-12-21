const SITE_URL = "https://exhibittix.com";

/** Referral codes are short letters and digits; anything else in a link is ignored, never shown. */
export function cleanReferralCode(raw: string | null | undefined): string | null {
  const code = (raw ?? "").trim().toUpperCase();
  return /^[A-Z0-9]{4,32}$/.test(code) ? code : null;
}

export function inviteUrl(code: string, origin: string = SITE_URL): string {
  return `${origin.replace(/\/$/, "")}/invite?code=${encodeURIComponent(code)}`;
}

export function inviteWhatsAppUrl(code: string, origin: string = SITE_URL): string {
  const text = `I run my events on ExhibitTix. Sign up as an organizer with my referral code ${code}: ${inviteUrl(code, origin)}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}
