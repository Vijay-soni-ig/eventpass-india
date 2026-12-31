import { prisma } from "./prisma";

/**
 * The one design for every email ExhibitTix sends: brand bar, heading, message, the event it is about, one clear button,
 * and who to ask for help. Mail apps ignore stylesheets, so it is tables with inline styles; it reads well without
 * pictures and on a phone. Every value is escaped here, so callers pass plain text only.
 */
export interface EmailEvent {
  title: string;
  when: string | null;
  where: string | null;
}

export interface EmailContent {
  title: string;
  /** Plain text. An empty line starts a new paragraph. */
  body: string;
  action?: { label: string; url: string };
  event?: EmailEvent | null;
  /** Several events to choose from (the weekly email); each opens its own page. */
  events?: Array<EmailEvent & { url: string; price: string | null }>;
  /** A one-time code, shown large so it is easy to type over. */
  code?: string;
  /** The small line at the bottom that says why this email came. */
  reason?: string;
  unsubscribeUrl?: string;
  supportEmail: string;
}

export const DEFAULT_SUPPORT_EMAIL = "support@exhibittix.com";

const NAVY = "#09264d";
const BLUE = "#0260d4";
const INK = "#10213a";
const MUTED = "#55637a";
const LINE = "#e1e7ef";
const GROUND = "#f2f5f9";
const FONT = "font-family:Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&": return "&amp;";
      case "<": return "&lt;";
      case ">": return "&gt;";
      case '"': return "&quot;";
      default: return "&#39;";
    }
  });
}

function siteAddress(): string {
  return (process.env.APP_BASE_URL ?? "http://localhost:5173").replace(/\/$/, "");
}

/** What the button says, from where it leads: "Open my ticket" tells more than "View in ExhibitTix". */
const LABEL_BY_EVENT: Record<string, string> = {
  REFUND_REQUESTED: "Review the request",
  ORGANIZER_PENDING_REMINDER: "Review the requests",
  ORGANIZER_NUDGE_FIRST_EVENT: "Read the guide",
  ORGANIZER_NUDGE_PUBLISH: "Finish my event",
  EVENT_REVIEW_REJECTED: "Make the changes",
  EVENT_CHECKOUT_REMINDER: "Finish booking",
  EVENT_WAITLIST_SPOT: "Get my ticket",
  EVENT_SALES_OPEN: "Get tickets",
  EVENT_TICKETS_AVAILABLE: "Get tickets",
  EVENT_FEEDBACK_REQUEST: "Rate the event",
  STALL_WAITLIST_OFFER: "Reserve the stall",
  STALL_RESERVATION_EXPIRED: "Choose a stall",
  STALL_INSTALMENT_REMINDER: "Pay now",
  PLATFORM_ANNOUNCEMENT: "Open ExhibitTix",
};
const LABEL_BY_PATH: Array<[RegExp, string]> = [
  [/^\/my-tickets\/event\//, "Open my ticket"],
  [/^\/my-tickets/, "Open my tickets"],
  [/^\/reset-password/, "Set a new password"],
  [/^\/organizer\/payments/, "Open payments"],
  [/^\/organizer\/registrations/, "Open registrations"],
  [/^\/organizer\/events\/./, "Open my event"],
  [/^\/organizer\/events/, "Open my events"],
  [/^\/organizer\/exhibitions/, "Open my exhibitions"],
  [/^\/exhibitor-dashboard\/participations/, "Open my booking"],
  [/^\/exhibitor-dashboard\/stalls/, "Open my stalls"],
  [/support/, "Open my request"],
  [/^\/(event|exhibition)\//, "View the event"],
  [/^\/events/, "Browse events"],
  [/^\/organizers\//, "View the organizer"],
  [/^\/help/, "Read the guide"],
  [/^\/weekend-plan\/confirm/, "Yes, send me the plan"],
];

export function actionLabel(actionUrl: string, eventType?: string): string {
  if (eventType && LABEL_BY_EVENT[eventType]) return LABEL_BY_EVENT[eventType];
  const path = actionUrl.startsWith(siteAddress()) ? actionUrl.slice(siteAddress().length) : actionUrl;
  return LABEL_BY_PATH.find(([pattern]) => pattern.test(path))?.[1] ?? "Open ExhibitTix";
}

/** "Fri, 15 Jan, 2027", or both days for a longer event. Event days are date-only, so they are read in UTC. */
export function eventDays(start: Date | null, end: Date | null): string | null {
  if (!start) return null;
  const day = (date: Date) => date.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return end && end.getTime() > start.getTime() ? `${day(start)} to ${day(end)}` : day(start);
}

async function aboutWhichEvent(payload: Record<string, unknown>, entityType: string | null, entityId: string | null): Promise<{ eventId?: string | null; exhibitionId?: string | null }> {
  const text = (value: unknown) => (typeof value === "string" && value ? value : null);
  if (text(payload.eventId)) return { eventId: text(payload.eventId) };
  if (text(payload.exhibitionId)) return { exhibitionId: text(payload.exhibitionId) };
  if (!entityId) return {};
  if (entityType === "Event") return { eventId: entityId };
  if (entityType === "Exhibition") return { exhibitionId: entityId };
  if (entityType === "ExhibitionExhibitor") {
    return (await prisma.exhibitionExhibitor.findUnique({ where: { id: entityId }, select: { exhibitionId: true } })) ?? {};
  }
  if (entityType === "RefundRequest") {
    const request = await prisma.refundRequest.findUnique({
      where: { id: entityId },
      select: { eventTicket: { select: { eventId: true } }, payment: { select: { stallBooking: { select: { exhibitionId: true } } } } },
    });
    return { eventId: request?.eventTicket?.eventId, exhibitionId: request?.payment.stallBooking?.exhibitionId };
  }
  return {};
}

/** The event a notice is about, for the card under the message. A notice about something else has none. */
export async function eventForEmail(payload: Record<string, unknown>, entityType: string | null, entityId: string | null): Promise<EmailEvent | null> {
  try {
    const { eventId, exhibitionId } = await aboutWhichEvent(payload, entityType, entityId);
    if (!eventId && !exhibitionId) return null;
    const event = await prisma.event.findFirst({
      where: eventId ? { id: eventId } : { exhibition: { id: exhibitionId! } },
      select: { title: true, startDate: true, endDate: true, venue: true, city: true },
    });
    if (!event) return null;
    return { title: event.title, when: eventDays(event.startDate, event.endDate), where: [event.venue, event.city].filter(Boolean).join(", ") || null };
  } catch {
    // The card is an extra: an email never fails to go out because of it.
    return null;
  }
}

export async function emailSupportAddress(): Promise<string> {
  const settings = await prisma.platformSettings.findUnique({ where: { id: "singleton" }, select: { supportEmail: true } }).catch(() => null);
  return settings?.supportEmail?.trim() || DEFAULT_SUPPORT_EMAIL;
}

function paragraphs(body: string): string {
  return body
    .trim()
    .split(/\n{2,}/)
    .map((part) => `<p style="margin:0 0 14px;${FONT};font-size:16px;line-height:25px;color:${INK}">${escapeHtml(part.trim()).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

export function renderEmailHtml(content: EmailContent): string {
  const { title, body, action, event, code, unsubscribeUrl, supportEmail } = content;
  const reason = content.reason ?? "You get this email because you have an account on ExhibitTix.";
  const row = (label: string, value: string) =>
    `<tr><td style="padding:3px 14px 3px 0;${FONT};font-size:14px;line-height:21px;color:${MUTED};vertical-align:top;white-space:nowrap">${label}</td><td style="padding:3px 0;${FONT};font-size:14px;line-height:21px;color:${INK}">${escapeHtml(value)}</td></tr>`;

  const eventCard = event
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 20px"><tr><td style="background:${GROUND};border-left:4px solid ${BLUE};border-radius:8px;padding:14px 18px">
<p style="margin:0 0 4px;${FONT};font-size:16px;line-height:23px;font-weight:600;color:${INK}">${escapeHtml(event.title)}</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0">${event.when ? row("When", event.when) : ""}${event.where ? row("Where", event.where) : ""}</table>
</td></tr></table>`
    : "";
  const eventList = (content.events ?? []).map((item) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 12px"><tr><td style="background:${GROUND};border-left:4px solid ${BLUE};border-radius:8px;padding:14px 18px">
<p style="margin:0 0 4px;${FONT};font-size:16px;line-height:23px;font-weight:600"><a href="${escapeHtml(item.url)}" style="color:${BLUE}">${escapeHtml(item.title)}</a></p>
<p style="margin:0;${FONT};font-size:14px;line-height:21px;color:${INK}">${escapeHtml([item.when, item.where, item.price].filter(Boolean).join(" · "))}</p>
</td></tr></table>`).join("");
  const codeBox = code
    ? `<p style="margin:4px 0 20px;padding:16px;background:${GROUND};border-radius:8px;text-align:center;${FONT};font-size:32px;line-height:40px;font-weight:700;letter-spacing:8px;color:${INK}">${escapeHtml(code)}</p>`
    : "";
  const button = action
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 4px"><tr><td style="background:${BLUE};border-radius:8px"><a href="${escapeHtml(action.url)}" style="display:inline-block;padding:13px 26px;${FONT};font-size:16px;line-height:22px;font-weight:600;color:#ffffff;text-decoration:none">${escapeHtml(action.label)}</a></td></tr></table>`
    : "";

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:0;background:${GROUND}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(body.replace(/\s+/g, " ").trim().slice(0, 140))}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${GROUND}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px">
<tr><td style="background:${NAVY};border-radius:12px 12px 0 0;padding:20px 28px"><img src="${escapeHtml(siteAddress())}/brand/email-logo.png" width="144" height="32" alt="ExhibitTix" style="display:block;border:0;${FONT};font-size:22px;line-height:32px;font-weight:700;color:#ffffff"></td></tr>
<tr><td style="background:#ffffff;border:1px solid ${LINE};border-top:0;border-radius:0 0 12px 12px;padding:28px">
<h1 style="margin:0 0 14px;${FONT};font-size:23px;line-height:31px;font-weight:700;color:${NAVY}">${escapeHtml(title)}</h1>
${codeBox}${paragraphs(body)}${eventCard}${eventList}${button}
</td></tr>
<tr><td style="padding:20px 28px;text-align:center;${FONT};font-size:13px;line-height:20px;color:${MUTED}">
Need help? Write to <a href="mailto:${escapeHtml(supportEmail)}" style="color:${BLUE}">${escapeHtml(supportEmail)}</a><br>
${escapeHtml(reason)}${unsubscribeUrl ? `<br><a href="${escapeHtml(unsubscribeUrl)}" style="color:${MUTED}">Stop these emails</a>` : ""}
</td></tr>
</table></td></tr></table>
</body></html>`;
}

/** The same message for mail apps that show plain text. */
export function renderEmailText(content: EmailContent): string {
  const { body, action, event, unsubscribeUrl, supportEmail } = content;
  return [
    body.trim(),
    event ? [event.title, event.when && `When: ${event.when}`, event.where && `Where: ${event.where}`].filter(Boolean).join("\n") : "",
    ...(content.events ?? []).map((item) => [item.title, [item.when, item.where, item.price].filter(Boolean).join(", "), item.url].filter(Boolean).join("\n")),
    action ? `${action.label}: ${action.url}` : "",
    `Need help? Write to ${supportEmail}`,
    unsubscribeUrl ? `Don't want these emails? Unsubscribe: ${unsubscribeUrl}` : "",
  ].filter(Boolean).join("\n\n");
}
