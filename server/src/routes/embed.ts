import { Router, type Response } from "express";
import { EMBED_CSS, EMBED_RESIZE_JS, EMBED_WIDGET_JS, embedMissingHtml, embedPageHtml } from "../lib/embedPage";
import { isEventModuleEnabled } from "../lib/eventModuleService";
import { eventHasEnded, PUBLIC_EVENT_STATUSES } from "../lib/eventLifecycle";
import { getPublishedFloorPlans } from "../lib/floorPlanQueries";
import { prisma } from "../lib/prisma";
import { getStallTypeSummary } from "../lib/stallSummary";
import { releaseExpiredReservations } from "../lib/stallReservationExpiry";
import { EMBED_VIEWS, embedFrameAncestors, type EmbedView } from "../lib/websiteEmbed";
import { eventPageRateLimit } from "../middleware/rateLimit";
import { publicEventTickets } from "./public";

/**
 * An event's tickets and stall map for the organizer's own website. These are the only pages of ExhibitTix another
 * website may show in a frame, and only the websites that organizer approved: the browser enforces frame-ancestors.
 * There is no login, no form and no payment here; every button opens ExhibitTix in a new tab.
 */
const router = Router();

const siteUrl = () => (process.env.APP_BASE_URL ?? process.env.SITE_URL ?? "https://exhibittix.com").replace(/\/$/, "");
const UUID = /^[0-9a-f-]{36}$/i;

function sendPage(res: Response, status: number, domains: string[], html: string) {
  // Old browsers read X-Frame-Options, which cannot name a website; every current one reads frame-ancestors.
  res.removeHeader("X-Frame-Options");
  res.setHeader("Content-Security-Policy", `default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors ${embedFrameAncestors(domains)}`);
  res.setHeader("Cache-Control", "no-store");
  return res.status(status).type("html").send(html);
}

function whenText(start: Date | null, end: Date | null): string | null {
  if (!start) return null;
  const format = (date: Date) => date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return end && end.getTime() !== start.getTime() ? `${format(start)} to ${format(end)}` : format(start);
}

router.get("/embed/event/:id", eventPageRateLimit, async (req, res) => {
  const show: EmbedView = EMBED_VIEWS.find((view) => view === req.query.show) ?? "both";
  const event = UUID.test(req.params.id)
    ? await prisma.event.findFirst({
        where: { id: req.params.id, status: { in: [...PUBLIC_EVENT_STATUSES] }, visibility: "public", archivedAt: null, organizer: { suspended: false } },
        select: {
          id: true, title: true, status: true, startDate: true, endDate: true, startTime: true, endTime: true, timezone: true, venue: true, city: true,
          organizer: { select: { embedDomains: true } }, exhibition: { select: { id: true } },
        },
      })
    : null;
  if (!event) return sendPage(res, 404, [], embedMissingHtml());

  const ended = eventHasEnded(event);
  const exhibitionId = event.exhibition?.id;
  if (exhibitionId && show !== "tickets") await releaseExpiredReservations(exhibitionId);
  const [tickets, stallTypes, plans] = await Promise.all([
    show === "stalls" || ended ? null : publicEventTickets(event.id),
    show === "tickets" || ended || !exhibitionId ? null : getStallTypeSummary(exhibitionId),
    show === "tickets" || ended || !exhibitionId ? [] : isEventModuleEnabled(event.id, "FLOOR_PLAN").then((on) => (on ? getPublishedFloorPlans(exhibitionId) : [])),
  ]);
  const nextSale = tickets && "nextSaleStartsAt" in tickets ? tickets.nextSaleStartsAt : null;
  return sendPage(res, 200, event.organizer.embedDomains, embedPageHtml({
    siteUrl: siteUrl(),
    event: { id: event.id, title: event.title, when: whenText(event.startDate, event.endDate), place: [event.venue, event.city].filter(Boolean).join(", ") || null },
    show,
    ended,
    tickets: tickets && {
      list: tickets.ticketTypes,
      paidOnSale: "paidTicketsOnSale" in tickets && tickets.paidTicketsOnSale === true,
      opens: nextSale ? nextSale.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: event.timezone }) : null,
    },
    stalls: stallTypes && { types: stallTypes.types, plans },
  }));
});

for (const [name, type, body] of [
  ["widget.css", "text/css", EMBED_CSS],
  ["widget.js", "text/javascript", EMBED_WIDGET_JS],
  ["resize.js", "text/javascript", EMBED_RESIZE_JS],
] as const) {
  router.get(`/embed/${name}`, (_req, res) => {
    // The organizer's page loads resize.js from its own address.
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.type(type).send(body);
  });
}

export default router;
