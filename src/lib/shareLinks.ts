/** Who a share link is for: attendees, or businesses booking a stall. */
export type ShareAudience = "visitor" | "exhibitor";

/** The message sent with a shared event link. Names the event when the title is known. */
export function shareMessage(audience: ShareAudience, title?: string): string {
  const name = title?.trim();
  if (audience === "visitor") return name ? `${name}: details and tickets` : "Event details and tickets";
  return name ? `${name}: book a stall as an exhibitor` : "Book a stall as an exhibitor";
}

/** A WhatsApp link that opens a chat with the message and the URL ready to send. */
export function whatsappShareUrl(audience: ShareAudience, url: string, title?: string): string {
  return `https://wa.me/?text=${encodeURIComponent(`${shareMessage(audience, title)}\n${url}`)}`;
}
