export type EmbedView = "both" | "tickets" | "stalls";

export const EMBED_VIEW_LABEL: Record<EmbedView, string> = { both: "Tickets and stalls", tickets: "Tickets", stalls: "Stalls" };

export const embedPath = (eventId: string, view: EmbedView) => `/embed/event/${eventId}?show=${view}`;

const attribute = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * The code an organizer pastes on their website. The frame works on its own; the script only makes it as tall as its
 * content, so a website that strips scripts still shows it, with a scroll bar.
 */
export function embedCode({ origin, eventId, view, title }: { origin: string; eventId: string; view: EmbedView; title?: string }): string {
  const name = attribute(`${EMBED_VIEW_LABEL[view]}${title ? `: ${title}` : ""}`);
  return `<iframe src="${origin}${embedPath(eventId, view)}" title="${name}" style="width:100%;height:600px;border:0" loading="lazy"></iframe>\n<script async src="${origin}/embed/resize.js"></script>`;
}
