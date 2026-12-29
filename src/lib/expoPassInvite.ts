/**
 * A friend's Expo Pass invite, remembered from the link they sent until the person buys a ticket. The invite only
 * counts for somebody who had no ticket yet, so it is handed in at checkout, before they pay.
 */
const KEY = "exhibittix.expoPassInvite";
const KEEP_MS = 14 * 24 * 60 * 60 * 1000;
const CODE = /^[A-Za-z0-9_-]{8}$/;

export const inviteLink = (origin: string, eventId: string, code: string) => `${origin}/event/${eventId}?pass=${code}`;

/** Reads "/event/<id>?pass=<code>"; anything else is null. */
export function inviteFromLocation(pathname: string, search: string): { eventId: string; code: string } | null {
  const eventId = /^\/event\/([0-9a-f-]{36})(?:\/|$)/i.exec(pathname)?.[1];
  const code = new URLSearchParams(search).get("pass") ?? "";
  return eventId && CODE.test(code) ? { eventId, code } : null;
}

export function rememberInvite(pathname: string, search: string, now = Date.now()): void {
  const invite = inviteFromLocation(pathname, search);
  if (!invite) return;
  try { localStorage.setItem(KEY, JSON.stringify({ ...invite, at: now })); } catch { /* storage blocked: the ticket matters more */ }
}

/** The remembered invite for this event, once: it is forgotten as soon as it is taken. */
export function takeInvite(eventId: string, now = Date.now()): string | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as { eventId?: string; code?: string; at?: number } | null;
    if (!saved || saved.eventId !== eventId) return null;
    localStorage.removeItem(KEY);
    return typeof saved.code === "string" && CODE.test(saved.code) && now - Number(saved.at) < KEEP_MS ? saved.code : null;
  } catch { return null; }
}
