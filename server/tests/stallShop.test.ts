import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { applyAsExhibitor, bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { signupUser } from "./helpers/phase21bFixtures";

/** Orders at a stall: server prices, one order per tap, and only the stall itself can say that it was paid. */

let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const visitorIds: string[] = [];
const ts = Date.now();
const DAY = 86_400_000;

before(async () => { ({ baseUrl, stop } = await startTestServer()); });
after(async () => {
  await cleanupOrganizers(organizerIds);
  await prisma.user.deleteMany({ where: { id: { in: visitorIds } } });
  await stop();
  await prisma.$disconnect();
});

async function call(token: string | null, method: string, path: string, body?: unknown) {
  const res = await fetch(`${baseUrl}/api${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function setUp(label: string) {
  const organizer = await bootstrapOrganizer(baseUrl, `shop-${label}`, ts);
  organizerIds.push(organizer.organizerId);
  const dates = { startDate: new Date(Date.now() - DAY), endDate: new Date(Date.now() + DAY) };
  const { eventId } = await prisma.exhibition.update({ where: { id: organizer.firstExhibitionId }, data: dates });
  await prisma.event.update({ where: { id: eventId! }, data: { ...dates, status: "PUBLISHED" } });
  const stalls = [];
  for (let i = 0; i < 2; i += 1) {
    const person = await applyAsExhibitor(baseUrl, organizer.firstExhibitionId, `shop-${label}-${i}`, ts);
    const row = await prisma.exhibitionExhibitor.update({ where: { id: person.participationId }, data: { status: "confirmed" } });
    stalls.push({ ...person, place: { eventId: eventId!, exhibitorBusinessId: row.exhibitorBusinessId } });
  }
  return { eventId: eventId!, stalls };
}

async function openShop(stall: Awaited<ReturnType<typeof setUp>>["stalls"][number]) {
  const pay = { upiId: "stall@okhdfcbank", payeeName: "Stall Owner" };
  assert.equal((await call(stall.token, "PUT", "/exhibitor/stall-shop/place", { ...stall.place, ...pay, open: true })).status, 409, "nothing to sell yet");
  const mug = (await call(stall.token, "POST", "/exhibitor/stall-shop/items", { ...stall.place, name: "Clay mug", price: 199.5 })).body;
  const lamp = (await call(stall.token, "POST", "/exhibitor/stall-shop/items", { ...stall.place, name: "Lamp", price: 90000 })).body;
  assert.equal((await call(stall.token, "PUT", "/exhibitor/stall-shop/place", { ...stall.place, ...pay, open: true })).status, 200);
  const shop = (await call(stall.token, "GET", `/exhibitor/stall-shop/place?${new URLSearchParams(stall.place)}`)).body;
  return { mug, lamp, token: shop.sign.link.split("/stall/")[1] as string };
}

test("a visitor orders without an account and the stall says when it is paid", async () => {
  const { stalls: [stall] } = await setUp("walk");
  const { mug, token } = await openShop(stall);
  const list = await call(null, "GET", `/stall-shop/${token}`);
  assert.equal(list.body.selling, true);
  assert.equal(list.body.items.length, 2);
  assert.equal(JSON.stringify(list.body).includes("okhdfcbank"), false, "the UPI ID is only shown with an order");

  const order = { requestKey: randomUUID(), name: "Asha", lines: [{ itemId: mug.id, price: 199.5, quantity: 3 }] };
  const [first, second] = await Promise.all([call(null, "POST", `/stall-shop/${token}/orders`, order), call(null, "POST", `/stall-shop/${token}/orders`, order)]);
  assert.equal(first.status, 201);
  assert.equal(first.body.orderId, second.body.orderId, "a double tap is one order");
  const path = `/stall-shop/order/${first.body.orderId}`;
  const seen = (await call(null, "GET", path)).body;
  assert.equal(seen.total, 598.5);
  assert.equal(seen.number, 1);
  assert.match(seen.pay.upiUri, /^upi:\/\/pay\?pa=stall%40okhdfcbank&pn=Stall%20Owner&am=598\.50&cu=INR/);

  await call(null, "POST", `${path}/said-paid`);
  assert.equal((await call(null, "GET", path)).body.status, "NEW", "saying it is not paying it");
  assert.equal((await call(null, "POST", `${path}/cancel`)).status, 409, "money may be on its way");

  const orders = () => call(stall.token, "GET", `/exhibitor/stall-shop/orders?${new URLSearchParams(stall.place)}`);
  assert.equal((await orders()).body.waiting[0].saidPaid, true);
  const move = (from: string, to: string) => call(stall.token, "POST", `/exhibitor/stall-shop/orders/${first.body.orderId}`, { from, to });
  assert.equal((await move("NEW", "HANDED_OVER")).status, 409, "not before it is paid");
  const both = await Promise.all([move("NEW", "PAID"), move("NEW", "CANCELLED")]);
  assert.deepEqual(both.map((res) => res.status).sort(), [200, 409], "two staff members, one outcome");
  if (both[0].status !== 200) return assert.equal((await call(null, "GET", path)).body.status, "CANCELLED");
  assert.equal((await call(null, "GET", path)).body.pay, null);
  assert.equal((await move("PAID", "HANDED_OVER")).status, 200);
  assert.deepEqual((await orders()).body.sold, { orders: 1, total: 598.5 });
});

test("prices, sold out and the UPI limit are checked by the server", async () => {
  const { stalls: [stall] } = await setUp("rules");
  const { mug, lamp, token } = await openShop(stall);
  const order = (lines: unknown[], name = "Ravi") => call(null, "POST", `/stall-shop/${token}/orders`, { requestKey: randomUUID(), name, lines });
  assert.equal((await order([{ itemId: mug.id, price: 1, quantity: 1 }])).body.code, "changed");
  assert.equal((await order([{ itemId: lamp.id, price: 90000, quantity: 2 }])).body.code, "too_much");
  assert.equal((await order([{ itemId: mug.id, price: 199.5, quantity: 0 }])).status, 400);
  assert.equal((await order([{ itemId: mug.id, price: 199.5, quantity: 1 }], " ")).status, 400);
  assert.equal((await call(stall.token, "PATCH", `/exhibitor/stall-shop/items/${mug.id}`, { soldOut: true })).body.soldOut, true);
  assert.equal((await order([{ itemId: mug.id, price: 199.5, quantity: 1 }])).body.code, "changed");

  // An order keeps the UPI ID it was made with.
  const made = await order([{ itemId: lamp.id, price: 90000, quantity: 1 }]);
  await call(stall.token, "PUT", "/exhibitor/stall-shop/place", { ...stall.place, open: false, upiId: "new@okaxis", payeeName: "Stall Owner" });
  assert.equal((await call(null, "GET", `/stall-shop/order/${made.body.orderId}`)).body.pay.upiId, "stall@okhdfcbank");
  assert.equal((await order([{ itemId: lamp.id, price: 90000, quantity: 1 }])).body.code, "closed");
  assert.equal((await call(null, "GET", `/stall-shop/${token}`)).body.items.length, 0);
});

test("only on the days of the event, and only the stall's own people", async () => {
  const { eventId, stalls: [stall, other] } = await setUp("own");
  const { mug, token } = await openShop(stall);
  const made = await call(null, "POST", `/stall-shop/${token}/orders`, { requestKey: randomUUID(), name: "Meera", lines: [{ itemId: mug.id, price: 199.5, quantity: 1 }] });
  assert.equal((await call(other.token, "GET", `/exhibitor/stall-shop/orders?${new URLSearchParams(stall.place)}`)).status, 404);
  assert.equal((await call(other.token, "POST", `/exhibitor/stall-shop/orders/${made.body.orderId}`, { from: "NEW", to: "PAID" })).status, 404);
  assert.equal((await call(other.token, "PATCH", `/exhibitor/stall-shop/items/${mug.id}`, { name: "Mug", price: 1 })).status, 404);
  assert.equal((await call(other.token, "DELETE", `/exhibitor/stall-shop/items/${mug.id}`)).status, 404);
  const visitor = await signupUser(baseUrl, `shop-visitor-${ts}@test.local`, "Visitor");
  visitorIds.push(visitor.userId);
  assert.equal((await call(visitor.token, "GET", "/exhibitor/stall-shop")).status, 403);

  await prisma.event.update({ where: { id: eventId }, data: { startDate: new Date(Date.now() + 5 * DAY), endDate: new Date(Date.now() + 6 * DAY) } });
  const early = (await call(null, "GET", `/stall-shop/${token}`)).body;
  assert.deepEqual([early.selling, early.day], [false, "BEFORE"]);
  await prisma.exhibitionExhibitor.updateMany({ where: { id: stall.participationId }, data: { status: "cancelled" } });
  assert.equal((await call(null, "GET", `/stall-shop/${token}`)).status, 404);
});
