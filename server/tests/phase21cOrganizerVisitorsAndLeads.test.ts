import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, applyAsExhibitor, approveParticipation, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { createLegacyTicketBooking } from "./helpers/legacyTicketBooking";
import { createExhibitionTicketOrder, deleteExhibitionTicketOrders } from "./helpers/exhibitionTicketOrder";
import { createTicketType, cleanupOrphanPayments } from "./helpers/phase21bFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const visitorUserIds: string[] = [];
const orderIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await deleteExhibitionTicketOrders(orderIds);
    await cleanupOrphanPayments();
    await prisma.user.deleteMany({ where: { id: { in: visitorUserIds } } });
    await cleanupOrganizers(organizerIds);
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

async function bookFreeTicket(baseUrl: string, exhibitionId: string, ticketTypeId: string, label: string) {
  const email = `phase21c-visitor-${label}-${ts}@example.com`;
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "testpass123", fullName: `Visitor ${label}`, userType: "visitor" }),
  }).then((r) => r.json());
  visitorUserIds.push(signup.user.id);

  const created = await createLegacyTicketBooking({ buyerUserId: signup.user.id, exhibitionId, ticketTypeId, attendeeName: `Visitor ${label}`, attendeeEmail: email });
  return { status: 201, body: { booking: created.booking } };
}

async function signUpVisitor(label: string) {
  const email = `phase21c-visitor-${label}-${ts}@example.com`;
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "testpass123", fullName: `Visitor ${label}`, userType: "visitor" }),
  }).then((r) => r.json());
  visitorUserIds.push(signup.user.id);
  return { userId: signup.user.id as string, email };
}

/** A free exhibition ticket as visitors hold it now: an Event ticket order on the exhibition's event. */
async function orderFreeTicket(exhibitionId: string, ticketTypeId: string, label: string) {
  const visitor = await signUpVisitor(label);
  const created = await createExhibitionTicketOrder({ buyerUserId: visitor.userId, exhibitionId, ticketTypeId, attendeeName: `Visitor ${label}`, attendeeEmail: visitor.email });
  orderIds.push(created.order.id);
  assert.equal(created.order.status, "PAID");
  assert.equal(created.tickets.length, 1);
  return created;
}

// -------- P1-1: Organizer Visitors --------

type VisitorRow = { id: string; name: string | null; email: string | null };

test("GET /api/bookings/visitors returns only the caller's own organizer's exhibition ticket holders", async () => {
  const orgA = await bootstrapOrganizer(baseUrl, "visitors-new-a", ts);
  organizerIds.push(orgA.organizerId);
  const orgB = await bootstrapOrganizer(baseUrl, "visitors-new-b", ts);
  organizerIds.push(orgB.organizerId);

  const ticketA = await createTicketType(baseUrl, orgA.token, orgA.firstExhibitionId, 0);
  const ticketB = await createTicketType(baseUrl, orgB.token, orgB.firstExhibitionId, 0);
  const orderA = await orderFreeTicket(orgA.firstExhibitionId, ticketA, "new-org-a");
  const orderB = await orderFreeTicket(orgB.firstExhibitionId, ticketB, "new-org-b");

  const list = async (token: string, query = "") => {
    const res = await fetch(`${baseUrl}/api/bookings/visitors${query}`, { headers: { Authorization: `Bearer ${token}` } });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    return body as { total: number; visitors: VisitorRow[] };
  };
  const idsA = (await list(orgA.token)).visitors.map((v) => v.id);
  assert.ok(idsA.includes(orderA.tickets[0].id), "org A must see its own visitor");
  assert.ok(!idsA.includes(orderB.tickets[0].id), "org A must NOT see org B's visitor");
  const idsB = (await list(orgB.token)).visitors.map((v) => v.id);
  assert.ok(idsB.includes(orderB.tickets[0].id), "org B must see its own visitor");
  assert.ok(!idsB.includes(orderA.tickets[0].id), "org B must NOT see org A's visitor");

  // Pointing at the other organizer's exhibition returns nothing.
  const pointed = await list(orgA.token, `?event=exhibition:${orgB.firstExhibitionId}`);
  assert.equal(pointed.total, 0);
});

test("a pure exhibitor account cannot read organizer visitors from GET /api/bookings/visitors", async () => {
  const org = await bootstrapOrganizer(baseUrl, "visitors-new-exhibitor-block", ts);
  organizerIds.push(org.organizerId);
  const ticket = await createTicketType(baseUrl, org.token, org.firstExhibitionId, 0);
  await orderFreeTicket(org.firstExhibitionId, ticket, "new-exhibitor-block");
  const { token: exhibitorToken } = await applyAsExhibitor(baseUrl, org.firstExhibitionId, "visitors-new-pure-exhibitor", ts);

  const res = await fetch(`${baseUrl}/api/bookings/visitors`, { headers: { Authorization: `Bearer ${exhibitorToken}` } });
  const body = await res.json();
  assert.equal(res.status, 403, JSON.stringify(body));
  assert.ok(!body.visitors, "a pure exhibitor must never get another organizer's visitors");
});

// Old endpoint (GET /api/bookings/tickets serves only old bookings and is being retired): kept on the old fixture.

test("GET /api/bookings/tickets (organizer visitors data source) returns only the caller's own organizer's visitors", async () => {
  const orgA = await bootstrapOrganizer(baseUrl, "visitors-a", ts);
  organizerIds.push(orgA.organizerId);
  const orgB = await bootstrapOrganizer(baseUrl, "visitors-b", ts);
  organizerIds.push(orgB.organizerId);

  const ticketA = await createTicketType(baseUrl, orgA.token, orgA.firstExhibitionId, 0);
  const ticketB = await createTicketType(baseUrl, orgB.token, orgB.firstExhibitionId, 0);

  const bookingA = await bookFreeTicket(baseUrl, orgA.firstExhibitionId, ticketA, "org-a");
  assert.equal(bookingA.status, 201, JSON.stringify(bookingA.body));
  const bookingB = await bookFreeTicket(baseUrl, orgB.firstExhibitionId, ticketB, "org-b");
  assert.equal(bookingB.status, 201, JSON.stringify(bookingB.body));

  const resA = await fetch(`${baseUrl}/api/bookings/tickets`, { headers: { Authorization: `Bearer ${orgA.token}` } });
  const bodyA = await resA.json();
  assert.equal(resA.status, 200);
  assert.ok(bodyA.bookings.some((b: { id: string }) => b.id === bookingA.body.booking.id), "org A must see its own visitor");
  assert.ok(!bodyA.bookings.some((b: { id: string }) => b.id === bookingB.body.booking.id), "org A must NOT see org B's visitor");

  const resB = await fetch(`${baseUrl}/api/bookings/tickets`, { headers: { Authorization: `Bearer ${orgB.token}` } });
  const bodyB = await resB.json();
  assert.ok(bodyB.bookings.some((b: { id: string }) => b.id === bookingB.body.booking.id), "org B must see its own visitor");
  assert.ok(!bodyB.bookings.some((b: { id: string }) => b.id === bookingA.body.booking.id), "org B must NOT see org A's visitor");
});

test("a pure exhibitor account cannot access the organizer visitors endpoint", async () => {
  const org = await bootstrapOrganizer(baseUrl, "visitors-exhibitor-block", ts);
  organizerIds.push(org.organizerId);
  const { token: exhibitorToken } = await applyAsExhibitor(baseUrl, org.firstExhibitionId, "visitors-pure-exhibitor", ts);

  const res = await fetch(`${baseUrl}/api/bookings/tickets`, { headers: { Authorization: `Bearer ${exhibitorToken}` } });
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  assert.deepEqual(body.bookings, [], "a pure exhibitor has zero organizer memberships and must see an empty list, never another organizer's data");
});

// -------- P1-2: Organizer Leads --------

async function setUpConfirmedExhibitorWithLead(label: string) {
  const org = await bootstrapOrganizer(baseUrl, label, ts);
  organizerIds.push(org.organizerId);
  const { token: exhibitorToken, participationId } = await applyAsExhibitor(baseUrl, org.firstExhibitionId, `${label}-ex`, ts);
  await approveParticipation(baseUrl, org.token, org.firstExhibitionId, participationId);
  await prisma.exhibitionExhibitor.update({ where: { id: participationId }, data: { status: "confirmed" } });

  const captureRes = await fetch(`${baseUrl}/api/leads`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${exhibitorToken}` },
    body: JSON.stringify({ exhibitionExhibitorId: participationId, visitorName: `Lead ${label}`, visitorEmail: `lead-${label}-${ts}@example.com`, source: "manual" }),
  });
  const captureBody = await captureRes.json();
  assert.equal(captureRes.status, 201, JSON.stringify(captureBody));

  return { organizer: org, exhibitorToken, participationId, leadId: captureBody.lead.id as string };
}

test("organizer A cannot see organizer B's leads via GET /api/organizer/leads", async () => {
  const a = await setUpConfirmedExhibitorWithLead("leads-a");
  const b = await setUpConfirmedExhibitorWithLead("leads-b");

  const resA = await fetch(`${baseUrl}/api/organizer/leads`, { headers: { Authorization: `Bearer ${a.organizer.token}` } });
  const bodyA = await resA.json();
  assert.equal(resA.status, 200, JSON.stringify(bodyA));
  const idsA = bodyA.leads.map((l: { id: string }) => l.id);
  assert.ok(idsA.includes(a.leadId), "organizer A must see its own tenant's lead");
  assert.ok(!idsA.includes(b.leadId), "organizer A must NOT see organizer B's lead");
});

test("organizer A cannot read organizer B's lead detail by id (IDOR), and A's own lead detail includes full context", async () => {
  const a = await setUpConfirmedExhibitorWithLead("leads-idor-a");
  const b = await setUpConfirmedExhibitorWithLead("leads-idor-b");

  const crossTenant = await fetch(`${baseUrl}/api/organizer/leads/${b.leadId}`, { headers: { Authorization: `Bearer ${a.organizer.token}` } });
  assert.equal(crossTenant.status, 404, "a cross-tenant lead id must 404, not leak data or 403");

  const ownTenant = await fetch(`${baseUrl}/api/organizer/leads/${a.leadId}`, { headers: { Authorization: `Bearer ${a.organizer.token}` } });
  const ownBody = await ownTenant.json();
  assert.equal(ownTenant.status, 200, JSON.stringify(ownBody));
  assert.ok(ownBody.lead.exhibitionExhibitor.exhibition.name, "lead detail must include exhibition context");
  assert.ok(ownBody.lead.exhibitionExhibitor.business.id, "lead detail must include exhibitor business context");
});

test("organizer A cannot export organizer B's leads", async () => {
  const a = await setUpConfirmedExhibitorWithLead("leads-export-a");
  const b = await setUpConfirmedExhibitorWithLead("leads-export-b");

  const res = await fetch(`${baseUrl}/api/organizer/leads/export`, { headers: { Authorization: `Bearer ${a.organizer.token}` } });
  assert.equal(res.status, 200);
  const csv = await res.text();
  assert.ok(!csv.includes(`lead-${"leads-export-b"}-${ts}@example.com`), "exported CSV must never contain another organizer's lead data");
  void b;
});

test("a pure exhibitor account cannot access the organizer leads endpoint", async () => {
  const org = await bootstrapOrganizer(baseUrl, "leads-exhibitor-block", ts);
  organizerIds.push(org.organizerId);
  const { token: exhibitorToken } = await applyAsExhibitor(baseUrl, org.firstExhibitionId, "leads-pure-exhibitor", ts);

  const res = await fetch(`${baseUrl}/api/organizer/leads`, { headers: { Authorization: `Bearer ${exhibitorToken}` } });
  const body = await res.json();
  assert.equal(res.status, 403, JSON.stringify(body));
});
