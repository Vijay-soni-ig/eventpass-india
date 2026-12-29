import type { Prisma } from "@prisma/client";
import { isCompanyQuestion, type BadgeInput } from "./badgePdf";
import { buildQrPayload } from "./eventTicketIssuance";

/** What a name badge is made from. */
export const BADGE_TICKET = {
  id: true,
  ticketCode: true,
  attendeeName: true,
  eventTicketType: { select: { name: true } },
  eventTicketOrder: { select: { answers: { select: { questionLabel: true, answer: true } } } },
} satisfies Prisma.EventTicketSelect;

/** The company line comes from a checkout question that asks for it. */
export function ticketBadge(ticket: Prisma.EventTicketGetPayload<{ select: typeof BADGE_TICKET }>, eventTitle: string): BadgeInput {
  return {
    attendeeName: ticket.attendeeName,
    company: ticket.eventTicketOrder.answers.find((answer) => isCompanyQuestion(answer.questionLabel) && answer.answer.trim())?.answer.trim() ?? null,
    ticketTypeName: ticket.eventTicketType.name,
    eventTitle,
    ticketCode: ticket.ticketCode,
    qrPayload: buildQrPayload(ticket.id, ticket.ticketCode),
  };
}
