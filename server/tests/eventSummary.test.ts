import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { cleanupOrganizers } from "./helpers/entitlementFixtures";

const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const createdEventIds: string[] = [];
const createdOrganizerIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    if (createdEventIds.length) {
      await prisma.eventRegistration.deleteMany({ where: { eventId: { in: createdEventIds } } });
      await prisma.event.deleteMany({ where: { id: { in: createdEventIds } } });
    }
    if (createdOrganizerIds.length) await cleanupOrganizers(createdOrganizerIds);
  } finally {
    await stop();
  }
});

const auth = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}` });

async function organizer(label: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `event-summary-${label}-${ts}` },
    body: JSON.stringify({ email: `event-summary-${label}-${ts}@example.com`, password: "TestPassword123!", fullName: `Summary ${label}`, userType: "exhibitor" }),
  });
  assert.equal(res.status, 201, await res.clone().text());
  const { token } = (await res.json()) as { token: string };
  const ex = await fetch(`${baseUrl}/api/exhibitions`, {
    method: "POST",
    headers: auth(token),
    body: JSON.stringify({ name: `Summary bootstrap ${label} ${ts}`, status: "draft", visibility: "public", ticketTypes: [], stalls: [] }),
  });
  assert.equal(ex.status, 201, await ex.clone().text());
  const body = (await ex.json()) as { exhibition: { organizerId: string } };
  createdOrganizerIds.push(body.exhibition.organizerId);
  return token;
}

test("event summary returns lifecycle counts to the owner and hides the event from other organizers", async () => {
  const ownerToken = await organizer("owner");
  const otherToken = await organizer("other");

  const created = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: auth(ownerToken),
    body: JSON.stringify({ eventType: "CONFERENCE", title: `Summary ${ts}`, status: "DRAFT", visibility: "public", city: "Pune", venue: "Hall" }),
  });
  assert.equal(created.status, 201, await created.clone().text());
  const eventId = ((await created.json()) as { event: { id: string } }).event.id;
  createdEventIds.push(eventId);

  await prisma.eventRegistration.createMany({
    data: [
      { eventId, fullName: "A", email: `a-${ts}@example.com`, status: "CONFIRMED", consentAccepted: true },
      { eventId, fullName: "B", email: `b-${ts}@example.com`, status: "CONFIRMED", consentAccepted: true },
      { eventId, fullName: "C", email: `c-${ts}@example.com`, status: "PENDING", consentAccepted: true },
    ],
  });

  const own = await fetch(`${baseUrl}/api/events/${eventId}/summary`, { headers: auth(ownerToken) });
  assert.equal(own.status, 200, await own.clone().text());
  const { summary } = (await own.json()) as {
    summary: {
      tickets: { sold: number; active: number; refunded: number };
      registrations: { confirmed: number; pending: number };
      checkIns: number;
      money: { grossPaid: number; refundedAmount: number; net: number } | null;
      exhibition: unknown;
    };
  };
  assert.equal(summary.registrations.confirmed, 2);
  assert.equal(summary.registrations.pending, 1);
  assert.equal(summary.tickets.sold, 0);
  assert.equal(summary.checkIns, 0);
  // The owner has payment:view, so money is present and reconciles to zero.
  assert.deepEqual(summary.money, { grossPaid: 0, refundedAmount: 0, net: 0 });
  assert.equal(summary.exhibition, null);

  const cross = await fetch(`${baseUrl}/api/events/${eventId}/summary`, { headers: auth(otherToken) });
  assert.equal(cross.status, 404);

  const anon = await fetch(`${baseUrl}/api/events/${eventId}/summary`);
  assert.equal(anon.status, 401);
});
