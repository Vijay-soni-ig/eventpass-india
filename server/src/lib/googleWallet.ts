import jwt from "jsonwebtoken";

/**
 * "Add to Google Wallet" for event tickets. Switched off unless the three settings below are present (see
 * docs/ops/WALLET_PASSES.md): without them the button is not shown and the route answers 503.
 */
export interface GoogleWalletConfig {
  issuerId: string;
  serviceAccountEmail: string;
  privateKey: string;
  /** The site the button is shown on; Google only accepts a save link clicked on one of these. */
  origins: string[];
}

export function googleWalletConfigFromEnv(env: NodeJS.ProcessEnv = process.env): GoogleWalletConfig | null {
  const issuerId = env.GOOGLE_WALLET_ISSUER_ID?.trim();
  const serviceAccountEmail = env.GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL?.trim();
  // Hosting dashboards keep a PEM on one line with literal "\n"s.
  const privateKey = env.GOOGLE_WALLET_PRIVATE_KEY?.replace(/\\n/g, "\n").trim();
  if (!issuerId || !serviceAccountEmail || !privateKey) return null;
  const origins = [(env.APP_BASE_URL ?? "http://localhost:5173").replace(/\/$/, "")];
  return { issuerId, serviceAccountEmail, privateKey, origins };
}

export interface WalletTicket {
  id: string;
  ticketCode: string;
  qrPayload: string;
  attendeeName: string;
  ticketTypeName: string;
  seatLabel: string | null;
  eventId: string;
  eventTitle: string;
  venue: string | null;
  city: string | null;
  /** The event's first and last moments as ISO strings with an offset, or null when the event has no date. */
  startsAt: string | null;
  endsAt: string | null;
  organizerName: string;
}

/** Google ids allow letters, digits, ".", "_" and "-" after the issuer id. */
const idPart = (value: string) => value.replace(/[^\w.-]/g, "_");

const text = (value: string) => ({ defaultValue: { language: "en-IN", value } });

/**
 * The signed "save" link. The pass carries the ticket's own QR payload, so it opens the door exactly like the PDF
 * ticket. The event's class is sent along each time, so Google creates it on the first save.
 */
export function googleWalletSaveUrl(config: GoogleWalletConfig, ticket: WalletTicket): string {
  const classId = `${config.issuerId}.event-${idPart(ticket.eventId)}`;
  const place = [ticket.venue, ticket.city].filter(Boolean).join(", ");
  const eventClass = {
    id: classId,
    issuerName: ticket.organizerName.slice(0, 80) || "ExhibitTix",
    reviewStatus: "UNDER_REVIEW",
    eventName: text(ticket.eventTitle),
    ...(place ? { venue: { name: text(ticket.venue || place), address: text(place) } } : {}),
    ...(ticket.startsAt ? { dateTime: { start: ticket.startsAt, ...(ticket.endsAt ? { end: ticket.endsAt } : {}) } } : {}),
  };
  const eventObject = {
    id: `${config.issuerId}.ticket-${idPart(ticket.id)}`,
    classId,
    state: "ACTIVE",
    ticketHolderName: ticket.attendeeName,
    ticketNumber: ticket.ticketCode,
    ticketType: text(ticket.ticketTypeName),
    ...(ticket.seatLabel ? { seatInfo: { seat: text(ticket.seatLabel) } } : {}),
    barcode: { type: "QR_CODE", value: ticket.qrPayload, alternateText: ticket.ticketCode },
  };
  const token = jwt.sign(
    {
      iss: config.serviceAccountEmail,
      aud: "google",
      typ: "savetowallet",
      origins: config.origins,
      payload: { eventTicketClasses: [eventClass], eventTicketObjects: [eventObject] },
    },
    config.privateKey,
    { algorithm: "RS256" },
  );
  return `https://pay.google.com/gp/v/save/${token}`;
}
