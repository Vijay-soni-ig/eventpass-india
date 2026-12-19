import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { createExhibitionTicketOrder, deleteExhibitionTicketOrders } from "./helpers/exhibitionTicketOrder";

let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const orderIds: string[] = [];
const ts = Date.now();

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await deleteExhibitionTicketOrders(orderIds);
    await cleanupOrganizers(organizerIds);
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

test("an exhibition ticket type's quantity can't go below what is already sold", async () => {
  const { token, organizerId, firstExhibitionId, userId } = await bootstrapOrganizer(baseUrl, "ticket-qty-sold", ts);
  organizerIds.push(organizerId);
  const ticketType = await prisma.ticketType.findFirstOrThrow({ where: { exhibitionId: firstExhibitionId } });
  const { order, tickets } = await createExhibitionTicketOrder({
    buyerUserId: userId,
    exhibitionId: firstExhibitionId,
    ticketTypeId: ticketType.id,
    attendeeName: "Buyer",
    attendeeEmail: `ticket-qty-${ts}@example.com`,
    quantity: 3,
  });
  orderIds.push(order.id);
  assert.equal(tickets.length, 3, "a free order is issued at once");

  const put = (body: unknown, id = ticketType.id) =>
    fetch(`${baseUrl}/api/exhibitions/${firstExhibitionId}/tickets/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });

  const below = await put({ quantity: 2 });
  assert.equal(below.status, 409);
  const body = await below.json();
  assert.equal(body.code, "QUANTITY_BELOW_SOLD");
  assert.equal(body.sold, 3);
  assert.match(body.error, /3 tickets are already sold/);
  assert.equal((await prisma.ticketType.findUniqueOrThrow({ where: { id: ticketType.id } })).quantity, 100, "unchanged");

  assert.equal((await put({ quantity: 3 })).status, 200, "down to exactly what is sold is fine");
  assert.equal((await put({ quantity: 50, visible: false })).status, 200, "raising it and hiding it are fine");
  assert.equal((await put({ name: "Renamed" })).status, 200, "edits without a quantity are untouched");

  assert.equal((await put({ quantity: 10 }, crypto.randomUUID())).status, 404, "an unknown ticket type is a 404");
});
