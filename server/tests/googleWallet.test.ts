import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test, before, after } from "node:test";
import jwt from "jsonwebtoken";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { googleWalletConfigFromEnv } from "../src/lib/googleWallet";
import { buildQrPayload } from "../src/lib/eventTicketIssuance";

// "Add to Google Wallet": off without credentials, and a signed save link carrying the ticket's own QR for its holder.
const ts = Date.now();
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
let baseUrl: string;
let stop: () => Promise<void>;
const userIds: string[] = [];
const eventIds: string[] = [];
let organizerToken: string;
let holderToken: string;
let holderUserId: string;
let strangerToken: string;
const ENV_KEYS = ["GOOGLE_WALLET_ISSUER_ID", "GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL", "GOOGLE_WALLET_PRIVATE_KEY"] as const;
const savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

function setWalletEnv(on: boolean) {
  if (on) {
    process.env.GOOGLE_WALLET_ISSUER_ID = "3388000000012345678";
    process.env.GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL = "wallet@example-project.iam.gserviceaccount.com";
    process.env.GOOGLE_WALLET_PRIVATE_KEY = PEM.replace(/\n/g, "\\n");
  } else {
    for (const key of ENV_KEYS) delete process.env[key];
  }
}

async function signup(label: string, userType: "visitor" | "exhibitor") {
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `gwallet-${label}` },
    body: JSON.stringify({ email: `gwallet-${label}-${ts}@example.com`, password: "TestPassword123!", fullName: `Wallet ${label}`, userType }),
  }).then((r) => r.json());
  userIds.push(res.user.id);
  return { token: res.token as string, userId: res.user.id as string };
}

async function call(token: string, path: string) {
  const res = await fetch(`${baseUrl}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  organizerToken = (await signup("organizer", "exhibitor")).token;
  const holder = await signup("holder", "visitor");
  holderToken = holder.token;
  holderUserId = holder.userId;
  strangerToken = (await signup("stranger", "visitor")).token;
  const boot = await fetch(`${baseUrl}/api/exhibitions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${organizerToken}` },
    body: JSON.stringify({ name: `Wallet bootstrap ${ts}`, status: "draft", visibility: "public", ticketTypes: [], stalls: [] }),
  });
  assert.equal(boot.status, 201, await boot.text());
});

after(async () => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    await prisma.eventTicket.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketOrder.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketReservation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.exhibition.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } finally {
    await stop();
  }
});

// The pass JSON, read loosely: the assertions below say what each field must hold.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type WalletJson = Record<string, any>;

let issued = 0;
async function issueTicket() {
  issued += 1;
  const created = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${organizerToken}` },
    body: JSON.stringify({ eventType: "CONCERT", title: `Wallet night ${ts}`, status: "DRAFT", visibility: "public" }),
  }).then((r) => r.json());
  const id = created.event.id as string;
  eventIds.push(id);
  const day = new Date(Date.now() + 5 * 86400000);
  day.setUTCHours(0, 0, 0, 0);
  await prisma.event.update({ where: { id }, data: { status: "PUBLISHED", startDate: day, endDate: day, startTime: "19:00", endTime: "22:30", timezone: "Asia/Kolkata", venue: "Phoenix Arena", city: "Pune" } });
  const type = await prisma.eventTicketType.create({ data: { eventId: id, name: "Gold", price: 0, currency: "INR", capacity: 5, maxPerOrder: 2, status: "ACTIVE" } });
  const reservation = await prisma.eventTicketReservation.create({
    data: { eventId: id, eventTicketTypeId: type.id, userId: holderUserId, attendeeName: "Asha Rao", attendeeEmail: `gwallet-holder-${ts}@example.com`, quantity: 1, unitPrice: 0, currency: "INR", status: "ACTIVE", expiresAt: new Date(Date.now() + 600000) },
  });
  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });
  const payment = await prisma.payment.create({ data: { amount: 0, baseAmount: 0, organizerAmount: 0, currency: "INR", provider: "test", status: "paid", pricingVersionId: pricingVersion.id } });
  const order = await prisma.eventTicketOrder.create({
    data: { eventId: id, reservations: { connect: { id: reservation.id } }, userId: holderUserId, paymentId: payment.id, quantity: 1, unitPrice: 0, subtotal: 0, totalAmount: 0, currency: "INR", status: "PAID" },
  });
  const ticket = await prisma.eventTicket.create({
    data: { eventId: id, eventTicketOrderId: order.id, eventTicketTypeId: type.id, userId: holderUserId, attendeeName: "Asha Rao", attendeeEmail: `gwallet-holder-${ts}@example.com`, ticketCode: `GW-${ts}-${issued}`, qrTokenHash: `gw-qr-${ts}-${issued}`, seatLabel: "B-12", status: "ACTIVE" },
  });
  return { eventId: id, ticket };
}

test("the settings: all three are needed, and a one-line key is read back as a PEM", () => {
  assert.equal(googleWalletConfigFromEnv({}), null);
  assert.equal(googleWalletConfigFromEnv({ GOOGLE_WALLET_ISSUER_ID: "1", GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL: "a@b" }), null);
  const config = googleWalletConfigFromEnv({ GOOGLE_WALLET_ISSUER_ID: " 1 ", GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL: "a@b", GOOGLE_WALLET_PRIVATE_KEY: "-----BEGIN-----\\nabc\\n-----END-----", APP_BASE_URL: "https://exhibittix.com/" });
  assert.equal(config?.issuerId, "1");
  assert.equal(config?.privateKey, "-----BEGIN-----\nabc\n-----END-----");
  assert.deepEqual(config?.origins, ["https://exhibittix.com"]);
});

test("switched off: the ticket says so and the link is refused", async () => {
  setWalletEnv(false);
  const { ticket } = await issueTicket();
  const detail = await call(holderToken, `/api/event-tickets/${ticket.id}`);
  assert.equal(detail.body.ticket.googleWalletAvailable, false);
  assert.equal((await call(holderToken, `/api/event-tickets/${ticket.id}/google-wallet`)).status, 503);
});

test("switched on: the holder gets a signed save link with the ticket's own QR; nobody else does", async () => {
  setWalletEnv(true);
  const { eventId, ticket } = await issueTicket();
  assert.equal((await call(holderToken, `/api/event-tickets/${ticket.id}`)).body.ticket.googleWalletAvailable, true);

  const res = await call(holderToken, `/api/event-tickets/${ticket.id}/google-wallet`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const prefix = "https://pay.google.com/gp/v/save/";
  assert.ok(res.body.url.startsWith(prefix));
  const claims = jwt.verify(res.body.url.slice(prefix.length), publicKey.export({ type: "spki", format: "pem" }).toString(), { algorithms: ["RS256"] }) as {
    iss: string; aud: string; typ: string;
    payload: { eventTicketClasses: WalletJson[]; eventTicketObjects: WalletJson[] };
  };
  assert.equal(claims.iss, "wallet@example-project.iam.gserviceaccount.com");
  assert.equal(claims.aud, "google");
  assert.equal(claims.typ, "savetowallet");
  const [eventClass] = claims.payload.eventTicketClasses;
  const [object] = claims.payload.eventTicketObjects;
  assert.equal(eventClass.id, `3388000000012345678.event-${eventId}`);
  assert.equal(eventClass.eventName.defaultValue.value, `Wallet night ${ts}`);
  assert.equal(eventClass.venue.address.defaultValue.value, "Phoenix Arena, Pune");
  assert.match(eventClass.dateTime.start, /T13:30:00\.000Z$/, "7 pm in India");
  assert.match(eventClass.dateTime.end, /T17:00:00\.000Z$/, "10:30 pm in India");
  assert.equal(object.id, `3388000000012345678.ticket-${ticket.id}`);
  assert.equal(object.classId, eventClass.id);
  assert.equal(object.ticketHolderName, "Asha Rao");
  assert.equal(object.ticketType.defaultValue.value, "Gold");
  assert.equal(object.seatInfo.seat.defaultValue.value, "B-12");
  assert.deepEqual(object.barcode, { type: "QR_CODE", value: buildQrPayload(ticket.id, ticket.ticketCode), alternateText: ticket.ticketCode });

  assert.equal((await call(strangerToken, `/api/event-tickets/${ticket.id}/google-wallet`)).status, 404, "someone else's ticket");
  await prisma.eventTicket.update({ where: { id: ticket.id }, data: { status: "REFUNDED" } });
  assert.equal((await call(holderToken, `/api/event-tickets/${ticket.id}/google-wallet`)).status, 409, "a refunded ticket opens no door");
});
