import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, login } from "./helpers/entitlementFixtures";
import { deleteExhibitionTicketOrders } from "./helpers/exhibitionTicketOrder";
import { convertLegacyTicketBookings } from "../src/lib/legacyTicketConversion";

// The platform Visitors list used to return only the newest 200 buyers, with no paging, so older visitors could not
// be reached or searched. It now pages on the server and reports the total.

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const userIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    const orders = await prisma.eventTicketOrder.findMany({ where: { userId: { in: userIds } }, select: { id: true } });
    await deleteExhibitionTicketOrders(orders.map((o) => o.id));
    await cleanupOrganizers(organizerIds);
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

test("visitors are paged with a total, searchable by name, email or phone, and a page past the end is clamped", async () => {
  const org = await bootstrapOrganizer(baseUrl, "visitor-paging", ts);
  organizerIds.push(org.organizerId);
  const legacyType = await prisma.ticketType.findFirstOrThrow({ where: { exhibitionId: org.firstExhibitionId }, select: { id: true } });
  for (let i = 0; i < 30; i += 1) {
    const user = await prisma.user.create({
      data: {
        email: `paged-visitor-${i}-${ts}@example.com`,
        passwordHash: "unused",
        fullName: `Paged Visitor ${ts} ${i}`,
        phone: i === 7 ? "+91 77777 31415" : null,
        userType: "visitor",
        createdAt: new Date(Date.UTC(2001, 0, 1, 0, i)),
      },
    });
    userIds.push(user.id);
    // An older booking, converted into an Event ticket order below the way every older booking is.
    await prisma.ticketBooking.create({ data: { exhibitionId: org.firstExhibitionId, ticketTypeId: legacyType.id, buyerUserId: user.id, attendeeName: user.fullName, attendeeEmail: user.email, paymentStatus: "paid" } });
  }
  const conversion = await convertLegacyTicketBookings({ exhibitionId: org.firstExhibitionId });
  assert.equal(conversion.converted, 30, JSON.stringify(conversion.skipped));
  const token = await login(baseUrl, "platform.admin@eventpass.test");
  const get = async (query: string) => {
    const res = await fetch(`${baseUrl}/api/platform/visitors${query}`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(res.status, 200);
    return (await res.json()) as { visitors: { email: string }[]; total: number; page: number; pageSize: number };
  };

  const first = await get(`?search=${encodeURIComponent(`Paged Visitor ${ts}`)}`);
  assert.equal(first.total, 30);
  assert.equal(first.pageSize, 25);
  assert.equal(first.visitors.length, 25);
  const second = await get(`?search=${encodeURIComponent(`Paged Visitor ${ts}`)}&page=2`);
  assert.equal(second.visitors.length, 5);
  assert.equal(new Set([...first.visitors, ...second.visitors].map((v) => v.email)).size, 30, "no visitor repeats across pages");
  // Newest first: the oldest one (i = 0) is the last on page 2.
  assert.equal(second.visitors.at(-1)?.email, `paged-visitor-0-${ts}@example.com`);

  const byPhone = await get(`?search=${encodeURIComponent("77777 31415")}`);
  assert.deepEqual(byPhone.visitors.map((v) => v.email), [`paged-visitor-7-${ts}@example.com`]);

  const beyond = await get(`?search=${encodeURIComponent(`Paged Visitor ${ts}`)}&page=40`);
  assert.equal(beyond.page, 2);
  assert.equal(beyond.visitors.length, 5);
});
