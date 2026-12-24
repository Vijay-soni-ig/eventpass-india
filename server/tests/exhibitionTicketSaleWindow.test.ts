import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { getPublicTicketSummaries } from "../src/routes/public";
import { verifyEventTicketTypeMappingInvariants } from "../src/lib/eventBackfill";

const ts = Date.now();
const day = 24 * 60 * 60 * 1000;
let baseUrl: string;
let stop: () => Promise<void>;
let organizer: Awaited<ReturnType<typeof bootstrapOrganizer>>;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  organizer = await bootstrapOrganizer(baseUrl, "exhibition-sale-window", ts);
});

after(async () => {
  if (organizer) await cleanupOrganizers([organizer.organizerId]);
  await stop();
  await prisma.$disconnect();
});

const send = (method: string, path: string, body?: unknown) =>
  fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${organizer.token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

test("an exhibition ticket's description and sale window reach the Event ticket type and the public list", async () => {
  const exhibitionId = organizer.firstExhibitionId;
  const exhibition = await prisma.exhibition.update({
    where: { id: exhibitionId },
    data: { status: "live", visibility: "public" },
    select: { eventId: true },
  });
  const eventId = exhibition.eventId!;
  await prisma.event.update({ where: { id: eventId }, data: { status: "PUBLISHED", visibility: "public", startDate: new Date(Date.now() + 30 * day), endDate: new Date(Date.now() + 32 * day) } });

  const saleStartsAt = new Date(Date.now() + 2 * day).toISOString();
  const saleEndsAt = new Date(Date.now() + 5 * day).toISOString();
  const created = await send("POST", `/api/exhibitions/${exhibitionId}/tickets`, { name: "Early bird", price: 0, quantity: 20, description: "All days", saleStartsAt, saleEndsAt });
  const createdBody = await created.json();
  assert.equal(created.status, 201, JSON.stringify(createdBody));
  const ticketId = createdBody.ticket.id as string;

  const mirror = await prisma.eventTicketType.findUniqueOrThrow({ where: { legacyTicketTypeId: ticketId } });
  assert.equal(mirror.description, "All days");
  assert.equal(mirror.saleStartsAt?.toISOString(), saleStartsAt);
  assert.equal(mirror.saleEndsAt?.toISOString(), saleEndsAt);

  const listed = async () => {
    const body = await (await fetch(`${baseUrl}/api/public/events/${eventId}/tickets`)).json();
    return (body.ticketTypes as { id: string; description: string | null }[]).find((type) => type.id === ticketId);
  };
  assert.equal(await listed(), undefined, "not listed before sales open");

  // A change that leaves the window alone keeps it.
  assert.equal((await send("PUT", `/api/exhibitions/${exhibitionId}/tickets/${ticketId}`, { price: 10 })).status, 200);
  assert.equal((await prisma.eventTicketType.findUniqueOrThrow({ where: { id: mirror.id } })).saleStartsAt?.toISOString(), saleStartsAt);

  // One end can't be moved past the other.
  const crossed = await send("PUT", `/api/exhibitions/${exhibitionId}/tickets/${ticketId}`, { saleEndsAt: new Date(Date.now() + day).toISOString() });
  assert.equal(crossed.status, 400);

  assert.equal((await send("PUT", `/api/exhibitions/${exhibitionId}/tickets/${ticketId}`, { saleStartsAt: null, saleEndsAt: null })).status, 200);
  assert.equal((await listed())?.description, "All days");
  assert.equal((await prisma.eventTicketType.findUniqueOrThrow({ where: { id: mirror.id } })).saleStartsAt, null);

  assert.equal((await send("PUT", `/api/exhibitions/${exhibitionId}/tickets/${ticketId}`, { saleEndsAt: new Date(Date.now() - day).toISOString() })).status, 200);
  assert.equal(await listed(), undefined, "not listed after sales close");
  // Cards and search don't quote a price from a ticket that isn't on sale.
  const summaries = await getPublicTicketSummaries([{ id: eventId, exhibitionId }]);
  const onSale = await prisma.ticketType.findMany({ where: { exhibitionId, id: { not: ticketId } }, select: { price: true } });
  assert.equal(summaries.get(eventId)?.minPrice, Math.min(...onSale.map((t) => Number(t.price))));
  const mismatches = await verifyEventTicketTypeMappingInvariants();
  assert.deepEqual(mismatches.filter((m) => m.legacyTicketTypeId === ticketId), []);
});
