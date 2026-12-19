import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { signupUser, cleanupOrphanPayments } from "./helpers/phase21bFixtures";
import { createExhibitionTicketOrder, deleteExhibitionTicketOrders } from "./helpers/exhibitionTicketOrder";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const visitorUserIds: string[] = [];
const exhibitorUserIds: string[] = [];
const orderIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await deleteExhibitionTicketOrders(orderIds);
    await cleanupOrphanPayments();
    const businesses = await prisma.exhibitorBusiness.findMany({ where: { ownerId: { in: exhibitorUserIds } }, select: { id: true } });
    const businessIds = businesses.map((b) => b.id);
    await prisma.document.deleteMany({ where: { exhibitorBusinessId: { in: businessIds } } });
    await prisma.exhibitorMembership.deleteMany({ where: { exhibitorBusinessId: { in: businessIds } } });
    await prisma.exhibitorBusiness.deleteMany({ where: { id: { in: businessIds } } });
    await prisma.user.deleteMany({ where: { id: { in: [...visitorUserIds, ...exhibitorUserIds] } } });
    await cleanupOrganizers(organizerIds);
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

async function createLimitedTicketType(baseUrl: string, organizerToken: string, exhibitionId: string, quantity: number) {
  const res = await fetch(`${baseUrl}/api/exhibitions/${exhibitionId}/tickets`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${organizerToken}` },
    body: JSON.stringify({ name: "Limited", price: 0, quantity }),
  });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  return body.ticket.id as string;
}

async function bookTicket(baseUrl: string, exhibitionId: string, ticketTypeId: string, label: string, quantity: number) {
  const email = `phase21c-stock-${label}-${ts}@example.com`;
  const { userId } = await signupUser(baseUrl, email, `Stock ${label}`, "visitor");
  visitorUserIds.push(userId);
  const created = await createExhibitionTicketOrder({ buyerUserId: userId, exhibitionId, ticketTypeId, attendeeName: `Stock ${label}`, attendeeEmail: email, quantity });
  orderIds.push(created.order.id);
  return created;
}

async function publicRemaining(baseUrl: string, exhibitionId: string, ticketTypeId: string) {
  const res = await fetch(`${baseUrl}/api/public/exhibitions/${exhibitionId}`);
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  return body.exhibition.ticketTypes.find((t: { id: string }) => t.id === ticketTypeId).remaining as number;
}

// -------- P2-3: Sold Out / remaining stall inventory (ticket-type stock enforcement) --------

test("a refunded ticket order's quantity is released back to remaining stock", async () => {
  const org = await bootstrapOrganizer(baseUrl, "stock-refund-release", ts);
  organizerIds.push(org.organizerId);
  const ticketTypeId = await createLimitedTicketType(baseUrl, org.token, org.firstExhibitionId, 1);

  const { order } = await bookTicket(baseUrl, org.firstExhibitionId, ticketTypeId, "refund-release-1", 1);
  assert.equal(await publicRemaining(baseUrl, org.firstExhibitionId, ticketTypeId), 0, "the ticket order holds the last seat");

  // Simulate the order being refunded (frees the seat) - directly writing what
  // finalizeRefundSuccess writes on a full refund (a free ticket cannot go
  // through the gateway refund path).
  await prisma.eventTicketOrder.update({ where: { id: order.id }, data: { status: "REFUNDED" } });
  await prisma.eventTicket.updateMany({ where: { eventTicketOrderId: order.id }, data: { status: "REFUNDED", refundedAt: new Date() } });
  await prisma.payment.update({ where: { id: order.paymentId }, data: { status: "refunded" } });

  assert.equal(await publicRemaining(baseUrl, org.firstExhibitionId, ticketTypeId), 1, "a refunded order must release its seat back to remaining stock");
});

test("the public exhibition detail endpoint reports real remaining stock, not the raw total allotment", async () => {
  const org = await bootstrapOrganizer(baseUrl, "stock-public-detail", ts);
  organizerIds.push(org.organizerId);
  const ticketTypeId = await createLimitedTicketType(baseUrl, org.token, org.firstExhibitionId, 3);
  await bookTicket(baseUrl, org.firstExhibitionId, ticketTypeId, "public-detail", 2);

  const res = await fetch(`${baseUrl}/api/public/exhibitions/${org.firstExhibitionId}`);
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  const ticketType = body.exhibition.ticketTypes.find((t: { id: string }) => t.id === ticketTypeId);
  assert.equal(ticketType.quantity, 3, "total allotment is unchanged");
  assert.equal(ticketType.remaining, 1, "remaining must reflect quantity minus sold, not the raw total");
});

// -------- P2-4: Document upload error handling --------

/** Bootstraps a fresh exhibitor's ExhibitorBusiness via the same first-use PUT /api/business path real signups go through. */
async function bootstrapExhibitorBusiness(baseUrl: string, token: string) {
  const res = await fetch(`${baseUrl}/api/business`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({}),
  });
  assert.equal(res.status, 200, JSON.stringify(await res.json()));
}

test("uploading an unsupported document file type returns 400 with a real reason, not a 500", async () => {
  const { userId, token } = await signupUser(baseUrl, `phase21c-doc-${ts}@example.com`, "Doc Uploader", "exhibitor");
  exhibitorUserIds.push(userId);
  await bootstrapExhibitorBusiness(baseUrl, token);

  const form = new FormData();
  form.append("file", new Blob(["not a real document"], { type: "text/plain" }), "notes.txt");

  const res = await fetch(`${baseUrl}/api/documents`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const body = await res.json();
  assert.equal(res.status, 400, JSON.stringify(body));
  assert.equal(typeof body.error, "string");
  assert.ok(body.error.length > 0 && !/stack|internal server error/i.test(body.error));
});

test("rejects a file whose bytes do not match the declared image MIME type", async () => {
  const { userId, token } = await signupUser(baseUrl, `phase21c-doc-mismatch-${ts}@example.com`, "Doc MIME Mismatch", "exhibitor");
  exhibitorUserIds.push(userId);
  await bootstrapExhibitorBusiness(baseUrl, token);

  const form = new FormData();
  form.append("file", new Blob(["this is not a PNG"], { type: "image/png" }), "fake.png");

  const res = await fetch(`${baseUrl}/api/documents`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const body = await res.json();
  assert.equal(res.status, 400, JSON.stringify(body));
  assert.match(body.error, /content does not match/i);
});

test("rejects uploads larger than the 5MB application boundary", async () => {
  const { userId, token } = await signupUser(baseUrl, `phase21c-doc-size-${ts}@example.com`, "Doc Size Limit", "exhibitor");
  exhibitorUserIds.push(userId);
  await bootstrapExhibitorBusiness(baseUrl, token);

  const oversized = new Uint8Array(5 * 1024 * 1024 + 1);
  oversized.set([0x25, 0x50, 0x44, 0x46, 0x2d]); // %PDF-
  const form = new FormData();
  form.append("file", new Blob([oversized], { type: "application/pdf" }), "oversized.pdf");

  const res = await fetch(`${baseUrl}/api/documents`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const body = await res.json();
  assert.equal(res.status, 400, JSON.stringify(body));
  assert.match(body.error, /5MB/i);
});

test("uploading a valid document still succeeds (no regression)", async () => {
  const { userId, token } = await signupUser(baseUrl, `phase21c-doc-ok-${ts}@example.com`, "Doc Uploader OK", "exhibitor");
  exhibitorUserIds.push(userId);
  await bootstrapExhibitorBusiness(baseUrl, token);

  const form = new FormData();
  form.append("file", new Blob([Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64")], { type: "image/png" }), "logo.png");

  const res = await fetch(`${baseUrl}/api/documents`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  assert.ok(body.document.id);

  // Cleanup the uploaded file's DB row (the on-disk file is harmless test
  // clutter under server/uploads, same accepted footprint prior phases'
  // document-upload tests already leave).
  await prisma.document.delete({ where: { id: body.document.id } });
});
