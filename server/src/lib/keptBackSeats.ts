import type { Prisma } from "@prisma/client";
import { syncSeatCapacity } from "./eventSeats";

/**
 * A seat that was kept off sale until the counter used it goes off sale again when its ticket no longer counts, instead
 * of quietly coming up for sale online. Run it in the transaction that cancels or refunds the tickets.
 */
export async function takeBackKeptSeats(tx: Prisma.TransactionClient, orderId: string, ticketIds: string[]) {
  if (ticketIds.length === 0) return;
  const sale = await tx.eventCounterSale.findUnique({ where: { orderId }, select: { keptBackSeatIds: true } });
  if (!sale || sale.keptBackSeatIds.length === 0) return;
  const seats = await tx.eventSeat.findMany({ where: { id: { in: sale.keptBackSeatIds }, ticketId: { in: ticketIds } }, select: { id: true, eventTicketType: { select: { id: true, maxPerOrder: true } } } });
  if (seats.length === 0) return;
  await tx.eventSeat.updateMany({ where: { id: { in: seats.map((seat) => seat.id) } }, data: { blocked: true } });
  const types = new Map(seats.map((seat) => [seat.eventTicketType.id, seat.eventTicketType.maxPerOrder]));
  for (const id of [...types.keys()].sort()) await syncSeatCapacity(tx, id, types.get(id)!);
}
