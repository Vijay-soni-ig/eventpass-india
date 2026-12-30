import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, applyAsExhibitor, approveParticipation, createStall, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { selectStall, initiatePayment, mockComplete } from "./helpers/phase21bFixtures";
import { createExhibitorPassToken, parseExhibitorPassToken } from "../src/lib/exhibitorPass";
import { buildStallInvoice } from "../src/lib/exhibitorInvoice";

/**
 * Exhibitor entry pass (QR) and invoice for a paid stall booking.
 * Every access check here goes through the HTTP API, the way a hostile client would.
 */

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

const get = (token: string | null, path: string) =>
  fetch(`${baseUrl}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });

async function setUp(label: string) {
  const { organizerId, token: organizerToken, firstExhibitionId } = await bootstrapOrganizer(baseUrl, label, ts);
  organizerIds.push(organizerId);
  const exhibitor = await applyAsExhibitor(baseUrl, firstExhibitionId, `${label}-exh`, ts);
  assert.equal((await approveParticipation(baseUrl, organizerToken, firstExhibitionId, exhibitor.participationId)).status, 200);
  const stall = await createStall(baseUrl, organizerToken, firstExhibitionId, 6000);
  assert.equal(stall.status, 201, JSON.stringify(stall.body));
  await prisma.stall.update({ where: { id: stall.body.stall.id }, data: { code: `T-${label.slice(0, 6)}`, stallType: "corner", size: "5m x 5m" } });
  const participation = await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: exhibitor.participationId } });
  return { organizerToken, exhibitionId: firstExhibitionId, exhibitorToken: exhibitor.token, participationId: exhibitor.participationId, stallId: stall.body.stall.id as string, businessId: participation.exhibitorBusinessId };
}

async function payForStall(ctx: Awaited<ReturnType<typeof setUp>>) {
  assert.equal((await selectStall(baseUrl, ctx.exhibitorToken, ctx.participationId, ctx.stallId)).status, 200);
  const pay = await initiatePayment(baseUrl, ctx.exhibitorToken, ctx.participationId);
  assert.equal(pay.status, 201, JSON.stringify(pay.body));
  const done = await mockComplete(baseUrl, ctx.exhibitorToken, pay.body.payment.id, "success");
  assert.equal(done.status, 200, JSON.stringify(done.body));
  return { paymentId: pay.body.payment.id as string, bookingId: pay.body.booking.id as string };
}

// ---------------------------------------------------------------- pure units

test("pass token: round-trips, and a tampered, truncated or foreign token never resolves", () => {
  const token = createExhibitorPassToken("booking-123");
  assert.match(token, /^EXH1\.booking-123\.[A-Za-z0-9_-]{24}$/);
  assert.equal(parseExhibitorPassToken(token), "booking-123");
  assert.equal(parseExhibitorPassToken(`  ${token}  `), "booking-123", "surrounding whitespace from a scanner is tolerated");

  assert.equal(parseExhibitorPassToken(token.replace("booking-123", "booking-124")), null, "swapping the id invalidates the signature");
  assert.equal(parseExhibitorPassToken(token.slice(0, -1) + (token.endsWith("A") ? "B" : "A")), null, "a changed signature is rejected");
  assert.equal(parseExhibitorPassToken(token.slice(0, -3)), null);
  assert.equal(parseExhibitorPassToken("EXH2.booking-123." + token.split(".")[2]), null, "wrong version prefix");
  assert.equal(parseExhibitorPassToken("booking-123"), null);
  assert.equal(parseExhibitorPassToken(""), null);
  assert.equal(parseExhibitorPassToken("EXH1..abc"), null);
  assert.equal(parseExhibitorPassToken(`EXH1.${"x".repeat(80)}.abc`), null, "oversized ids are refused before any hashing");
  assert.equal(parseExhibitorPassToken("EXH1.a b.abc"), null);
});

test("invoice builder: itemises from stored amounts, reconciles to the charged subtotal and never invents tax", () => {
  const base = {
    paymentId: "11111111-2222-3333-4444-555555555555",
    paymentStatus: "paid",
    currency: "INR",
    paidAt: new Date("2027-03-05T10:00:00Z"),
    baseAmount: "13000.00",
    platformFeeAmount: "0",
    feePaidBy: "organizer",
    taxAmount: "0",
    taxPercent: null,
    discountAmount: "0",
    amount: "13000.00",
    refundedAmount: "0",
    stall: { code: "B-01", stallType: "corner", size: "5m x 5m", price: "8000" },
    addOns: [{ name: "Extra Power Socket", quantity: 2, unitPrice: "2500", lineTotal: "5000" }],
    exhibition: { name: "Expo", venue: "Hall", city: "Pune", startDate: new Date("2027-04-01"), endDate: new Date("2027-04-03") },
    seller: { name: "Org", address: null, gstin: null, pan: null },
    buyer: { name: "Biz", address: null, gstin: null, pan: null },
  };
  const invoice = buildStallInvoice(base);
  assert.equal(invoice.invoiceNumber, "INV-2027-11111111");
  assert.equal(invoice.lines.length, 2);
  assert.equal(invoice.lines[0].amount, 8000);
  assert.match(invoice.lines[0].description, /B-01/);
  assert.equal(invoice.subtotal, 13000);
  assert.equal(invoice.total, 13000);
  assert.equal(invoice.tax, null, "no tax line when none was charged");
  assert.equal(invoice.platformFee, null);

  // Lines that do not add up to the charged subtotal get an explicit adjustment line.
  const adjusted = buildStallInvoice({ ...base, baseAmount: "13500.00", amount: "13500.00" });
  assert.equal(adjusted.lines.at(-1)?.description, "Price adjustment");
  assert.equal(adjusted.lines.at(-1)?.amount, 500);
  assert.equal(adjusted.lines.reduce((sum, line) => sum + line.amount, 0), adjusted.subtotal);

  const taxed = buildStallInvoice({ ...base, taxAmount: "2340.00", taxPercent: "18.00", amount: "15340.00" });
  assert.deepEqual(taxed.tax, { percent: 18, amount: 2340 });
  assert.equal(taxed.total, 15340);

  assert.equal(buildStallInvoice({ ...base, paymentStatus: "refunded", refundedAmount: "13000" }).status, "refunded");
  assert.equal(buildStallInvoice({ ...base, paymentStatus: "partially_refunded", refundedAmount: "1000" }).status, "partially_refunded");
});

// ---------------------------------------------------------------- HTTP: before payment

test("an unpaid booking has neither a pass nor an invoice (409), and anonymous callers are refused", async () => {
  const ctx = await setUp("unpaid");
  assert.equal((await get(null, `/api/exhibitor/participations/${ctx.participationId}/pass`)).status, 401);
  assert.equal((await get(null, `/api/exhibitor/participations/${ctx.participationId}/invoice`)).status, 401);

  // Approved, nothing booked yet.
  assert.equal((await get(ctx.exhibitorToken, `/api/exhibitor/participations/${ctx.participationId}/pass`)).status, 409);
  assert.equal((await get(ctx.exhibitorToken, `/api/exhibitor/participations/${ctx.participationId}/invoice`)).status, 409);

  // Reserved and payment started, but not paid: still nothing to issue.
  assert.equal((await selectStall(baseUrl, ctx.exhibitorToken, ctx.participationId, ctx.stallId)).status, 200);
  assert.equal((await initiatePayment(baseUrl, ctx.exhibitorToken, ctx.participationId)).status, 201);
  assert.equal((await get(ctx.exhibitorToken, `/api/exhibitor/participations/${ctx.participationId}/pass`)).status, 409, "a pending payment must not yield a pass");
  assert.equal((await get(ctx.exhibitorToken, `/api/exhibitor/participations/${ctx.participationId}/invoice`)).status, 409);
});

// ---------------------------------------------------------------- HTTP: after payment

test("a paid booking returns a signed pass and an invoice that matches what was charged; both are audit-logged", async () => {
  const ctx = await setUp("paid");
  const { paymentId, bookingId } = await payForStall(ctx);

  const passRes = await get(ctx.exhibitorToken, `/api/exhibitor/participations/${ctx.participationId}/pass`);
  assert.equal(passRes.status, 200, await passRes.clone().text());
  const pass = (await passRes.json()) as { token: string; qrImage: string; pass: { bookingId: string; stallCode: string; businessName: string } };
  assert.equal(parseExhibitorPassToken(pass.token), bookingId, "the token resolves to this exact booking");
  assert.match(pass.qrImage, /^data:image\/png;base64,/);
  assert.equal(pass.pass.bookingId, bookingId);
  assert.ok(!pass.token.includes("@") && !JSON.stringify(pass.token).includes("Phase20C"), "the QR payload must carry no personal or business data");

  const invRes = await get(ctx.exhibitorToken, `/api/exhibitor/participations/${ctx.participationId}/invoice`);
  assert.equal(invRes.status, 200, await invRes.clone().text());
  const { invoice } = (await invRes.json()) as { invoice: ReturnType<typeof buildStallInvoice> };
  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  assert.equal(invoice.total, Number(payment.amount), "the invoice total is the amount actually charged");
  assert.equal(invoice.subtotal, Number(payment.baseAmount));
  assert.equal(invoice.lines[0].amount, 6000, "the stall line is the stall price");
  assert.equal(invoice.stall.code, `T-paid`.slice(0, 8));
  assert.equal(invoice.status, "paid");
  assert.match(invoice.invoiceNumber, /^INV-\d{4}-[0-9A-F]{8}$/);
  assert.equal(invoice.buyer.name.length > 0, true);
  assert.equal(invoice.seller.name.length > 0, true);

  for (const [action, entityId] of [["exhibitor.pass_issued", bookingId], ["exhibitor.invoice_generated", paymentId]] as const) {
    assert.ok(await prisma.auditLog.findFirst({ where: { action, entityId } }), `${action} must be audit-logged`);
  }
});

test("ownership: another exhibitor, an organizer and a visitor cannot read my pass or invoice", async () => {
  const mine = await setUp("own-a");
  await payForStall(mine);
  const other = await setUp("own-b");

  for (const kind of ["pass", "invoice"]) {
    const path = `/api/exhibitor/participations/${mine.participationId}/${kind}`;
    const crossTenant = await get(other.exhibitorToken, path);
    assert.equal(crossTenant.status, 404, `another exhibitor's ${kind} request must read as not found, got ${crossTenant.status}`);
    assert.ok(!(await crossTenant.text()).includes("EXH1"), "nothing about the booking may leak");
    const asOrganizer = await get(mine.organizerToken, path);
    assert.ok([403, 404].includes(asOrganizer.status), `an organizer must not read an exhibitor's ${kind} through this route (got ${asOrganizer.status})`);
  }
  // A guessed participation id is indistinguishable from a missing one.
  assert.equal((await get(mine.exhibitorToken, "/api/exhibitor/participations/does-not-exist/pass")).status, 404);
});

test("a refunded payment still has an invoice (marked refunded) but no longer a pass", async () => {
  const ctx = await setUp("refunded");
  const { paymentId } = await payForStall(ctx);
  await prisma.payment.update({ where: { id: paymentId }, data: { status: "refunded", refundedAmount: (await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } })).amount } });

  assert.equal((await get(ctx.exhibitorToken, `/api/exhibitor/participations/${ctx.participationId}/pass`)).status, 409, "no pass once the money is returned");
  const inv = await get(ctx.exhibitorToken, `/api/exhibitor/participations/${ctx.participationId}/invoice`);
  assert.equal(inv.status, 200);
  assert.equal(((await inv.json()) as { invoice: { status: string } }).invoice.status, "refunded");
});

// ---------------------------------------------------------------- HTTP: organizer verification

test("organizer verification resolves a valid pass for its own exhibition only", async () => {
  const ctx = await setUp("verify");
  const { bookingId } = await payForStall(ctx);
  await prisma.exhibitorBusiness.update({ where: { id: ctx.businessId }, data: { companyName: "Verify Test Co" } });
  const token = createExhibitorPassToken(bookingId);

  const ok = await get(ctx.organizerToken, `/api/bookings/stalls/pass/${token}`);
  assert.equal(ok.status, 200, await ok.clone().text());
  const body = (await ok.json()) as { valid: boolean; pass: { bookingId: string; businessName: string; stall: { code: string } } };
  assert.equal(body.valid, true);
  assert.equal(body.pass.bookingId, bookingId);
  assert.equal(body.pass.businessName, "Verify Test Co");
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "exhibitor.pass_verified", entityId: bookingId } }), "verification is audit-logged");

  // At the entrance the scanner says which event it is for: the right one opens, another one doesn't.
  const { exhibition } = await prisma.stallBooking.findUniqueOrThrow({ where: { id: bookingId }, select: { exhibition: { select: { eventId: true } } } });
  if (exhibition.eventId) assert.equal((await get(ctx.organizerToken, `/api/bookings/stalls/pass/${token}?eventId=${exhibition.eventId}`)).status, 200);
  const wrongEvent = await get(ctx.organizerToken, `/api/bookings/stalls/pass/${token}?eventId=00000000-0000-4000-8000-000000000000`);
  assert.equal(wrongEvent.status, 409);
  assert.ok(!(await wrongEvent.text()).includes("Verify Test Co"), "a pass for another event names nobody");
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "exhibitor.pass_rejected_wrong_event", entityId: bookingId } }), "a refused pass is audit-logged");

  // Forged / malformed tokens read as "not found", not as an error that reveals the format.
  assert.equal((await get(ctx.organizerToken, `/api/bookings/stalls/pass/${token.slice(0, -2)}xx`)).status, 404);
  assert.equal((await get(ctx.organizerToken, `/api/bookings/stalls/pass/EXH1.${bookingId}.forged`)).status, 404);
  assert.equal((await get(ctx.organizerToken, "/api/bookings/stalls/pass/not-a-token")).status, 404);

  // Not the exhibitor, not anonymous, not a different organizer.
  assert.equal((await get(null, `/api/bookings/stalls/pass/${token}`)).status, 401);
  assert.ok([403, 404].includes((await get(ctx.exhibitorToken, `/api/bookings/stalls/pass/${token}`)).status), "an exhibitor cannot use the organizer scanner endpoint");
  const stranger = await bootstrapOrganizer(baseUrl, "verify-stranger", ts);
  organizerIds.push(stranger.organizerId);
  const crossOrg = await get(stranger.token, `/api/bookings/stalls/pass/${token}`);
  assert.ok([403, 404].includes(crossOrg.status), `another organizer must not resolve this pass (got ${crossOrg.status})`);
  assert.ok(!(await crossOrg.text()).includes(String(body.pass.businessName)), "no business details to the wrong organizer");

  // A refund makes the same QR read as invalid.
  const payment = await prisma.stallBooking.findUniqueOrThrow({ where: { id: bookingId }, select: { paymentId: true } });
  await prisma.payment.update({ where: { id: payment.paymentId! }, data: { status: "refunded" } });
  const refunded = await get(ctx.organizerToken, `/api/bookings/stalls/pass/${token}`);
  assert.equal(refunded.status, 200);
  assert.equal(((await refunded.json()) as { valid: boolean }).valid, false, "a refunded booking must not validate");
});
