import type { Prisma, User } from "@prisma/client";

/**
 * Signing up with a password doesn't prove that the address is one's own. Tickets that someone else put in an account
 * because of its address (sold or given at a counter, or passed on by another visitor) therefore stay hidden until the
 * address is confirmed: otherwise anyone could sign up with a stranger's address and collect that person's QR codes.
 * The email with the ticket goes to the address itself. What people bought themselves is always there.
 */
export const emailProven = (user: Pick<User, "emailVerifiedAt">) => user.emailVerifiedAt !== null;

export const UNPROVEN_EMAIL_TICKET = { error: "Confirm your email address to see this ticket.", code: "EMAIL_NOT_CONFIRMED" } as const;

/** Orders this person placed themselves, or all of them once the address is confirmed. */
export const ownOrders = (user: Pick<User, "id" | "emailVerifiedAt">) =>
  (emailProven(user) ? {} : { counterSale: { is: null } }) satisfies Prisma.EventTicketOrderWhereInput;

/** The same for tickets. */
export const ownTickets = (user: Pick<User, "id" | "emailVerifiedAt">) =>
  (emailProven(user) ? {} : { eventTicketOrder: { is: { userId: user.id, counterSale: { is: null } } } }) satisfies Prisma.EventTicketWhereInput;

/** How many tickets of this account stay hidden until its address is confirmed. */
export async function hiddenTicketCount(db: Pick<Prisma.TransactionClient, "eventTicket">, user: Pick<User, "id" | "emailVerifiedAt">, eventId?: string | null) {
  if (emailProven(user)) return 0;
  return db.eventTicket.count({ where: { userId: user.id, ...(eventId ? { eventId } : {}), NOT: ownTickets(user) } });
}
