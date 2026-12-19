import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { convertLegacyLeads, convertRemainingLegacyLeads, undoLegacyLeadConversion } from "../src/lib/legacyLeadConversion";
import { convertLegacyTicketBookings, undoLegacyTicketConversion } from "../src/lib/legacyTicketConversion";
import { createLegacyTicketBooking } from "./helpers/legacyTicketBooking";
import { startTestServer } from "./helpers/testServer";
import { applyAsExhibitor, approveParticipation, bootstrapOrganizer, cleanupOrganizers, createExhibition, setSubscription } from "./helpers/entitlementFixtures";
import { signupUser } from "./helpers/phase21bFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const userIds: string[] = [];
let exhibitionId = "";

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    if (exhibitionId) {
      await undoLegacyLeadConversion({ exhibitionId });
      await undoLegacyTicketConversion({ exhibitionId });
      await prisma.lead.deleteMany({ where: { exhibitionExhibitor: { exhibitionId } } });
      await prisma.ticketBooking.deleteMany({ where: { exhibitionId } });
    }
    await cleanupOrganizers(organizerIds);
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

const leadRows = () => prisma.lead.findMany({ where: { exhibitionExhibitor: { exhibitionId } }, orderBy: { id: "asc" } });

test("old exhibition leads become Event leads on the exhibition's event, keep their ticket, and can be put back exactly", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "legacy-leads", ts);
  organizerIds.push(owner.organizerId);
  await setSubscription(owner.organizerId, "enterprise", "active");
  const created = await createExhibition(baseUrl, owner.token, "Legacy Leads Expo", {
    startDate: "2030-06-01",
    endDate: "2030-06-02",
    ticketTypes: [{ name: "Entry", price: 0, quantity: 50, taxPercent: 0, visible: true }],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  exhibitionId = created.body.exhibition.id;
  const eventId = (await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId }, select: { eventId: true } })).eventId!;

  const exhibitor = await applyAsExhibitor(baseUrl, exhibitionId, "legacy-leads-exhibitor", ts);
  userIds.push(exhibitor.userId);
  await approveParticipation(baseUrl, owner.token, exhibitionId, exhibitor.participationId);
  const participation = await prisma.exhibitionExhibitor.update({ where: { id: exhibitor.participationId }, data: { status: "confirmed" } });

  const visitor = await signupUser(baseUrl, `legacy-leads-visitor-${ts}@example.com`, "Meera Shah", "visitor");
  userIds.push(visitor.userId);
  const { booking } = await createLegacyTicketBooking({
    buyerUserId: visitor.userId, exhibitionId, ticketTypeId: created.body.exhibition.ticketTypes[0].id,
    attendeeName: "Meera Shah", attendeeEmail: `legacy-leads-visitor-${ts}@example.com`,
  });

  const followUp = new Date("2030-06-05T10:00:00.000Z");
  const scanned = await prisma.lead.create({
    data: { exhibitionExhibitorId: participation.id, ticketBookingId: booking.id, source: "qr_scan", status: "interested", priority: "high", capturedByUserId: exhibitor.userId, assignedToUserId: exhibitor.userId, followUpDate: followUp, notes: "Wants a demo" },
  });
  const manual = await prisma.lead.create({
    data: { exhibitionExhibitorId: participation.id, visitorName: "Walk-in Visitor", visitorEmail: `walkin-${ts}@example.com`, source: "manual", status: "lost", priority: "low", capturedByUserId: exhibitor.userId },
  });

  // The visitor's ticket is converted first (as at API start), which keeps the scanned lead's contact on it.
  assert.equal((await convertLegacyTicketBookings({ exhibitionId })).converted, 1);
  const before = await leadRows();
  assert.equal(before.length, 2);

  const report = await convertLegacyLeads({ exhibitionId });
  assert.deepEqual(report, { examined: 2, converted: 2, merged: 0, linkedExhibitions: [] });
  assert.equal(await prisma.lead.count({ where: { exhibitionExhibitor: { exhibitionId } } }), 0, "old leads move out of `leads`");

  const ticket = await prisma.eventTicket.findFirstOrThrow({ where: { eventId } });
  const eventLeads = await prisma.eventLead.findMany({ where: { eventId }, include: { followUps: true }, orderBy: { visitorName: "asc" } });
  assert.equal(eventLeads.length, 2);
  const [fromScan, walkIn] = eventLeads;
  assert.equal(fromScan.visitorName, "Meera Shah");
  assert.equal(fromScan.ticketId, ticket.id, "a scanned lead keeps the ticket it was captured from");
  assert.equal(fromScan.exhibitorBusinessId, participation.exhibitorBusinessId);
  assert.equal(fromScan.exhibitionExhibitorId, participation.id);
  assert.deepEqual([fromScan.status, fromScan.priority, fromScan.source], ["INTERESTED", "HIGH", "QR_SCAN"]);
  assert.equal(fromScan.capturedAt.toISOString(), scanned.capturedAt.toISOString());
  assert.equal(fromScan.followUps.length, 1);
  assert.equal(fromScan.followUps[0].dueAt.toISOString(), followUp.toISOString());
  assert.equal(fromScan.followUps[0].assignedToUserId, exhibitor.userId);
  assert.deepEqual([walkIn.visitorName, walkIn.status, walkIn.priority, walkIn.source, walkIn.ticketId], ["Walk-in Visitor", "LOST", "LOW", "MANUAL", null]);

  // The organizer's and the exhibitor's lead lists now come from one table.
  const exhibitorLeads = await fetch(`${baseUrl}/api/event-leads?eventId=${eventId}&exhibitorBusinessId=${participation.exhibitorBusinessId}`, {
    headers: { Authorization: `Bearer ${exhibitor.token}` },
  }).then((r) => r.json());
  assert.equal(exhibitorLeads.pagination.total, 2, JSON.stringify(exhibitorLeads));

  // Undo puts both old leads back exactly (the scanned one without its booking, which is itself converted).
  assert.deepEqual(await undoLegacyLeadConversion({ exhibitionId }), { leads: 2 });
  assert.equal(await prisma.eventLead.count({ where: { eventId } }), 0);
  const restored = await leadRows();
  assert.deepEqual(restored.map((lead) => ({ ...lead, ticketBookingId: null })), before.map((lead) => ({ ...lead, ticketBookingId: null })));
  assert.equal(manual.id, restored.find((lead) => lead.source === "manual")?.id);
});

test("a lead the visitor already has on the Event side merges into it, and the start-up run converts once", async () => {
  const eventId = (await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId }, select: { eventId: true } })).eventId!;
  const ticket = await prisma.eventTicket.findFirstOrThrow({ where: { eventId } });
  const scanned = await prisma.lead.findFirstOrThrow({ where: { exhibitionExhibitor: { exhibitionId }, source: "qr_scan" }, include: { exhibitionExhibitor: true } });
  const existing = await prisma.eventLead.create({
    data: { eventId, exhibitorBusinessId: scanned.exhibitionExhibitor.exhibitorBusinessId, exhibitionExhibitorId: scanned.exhibitionExhibitorId, ticketId: ticket.id, visitorName: "Meera Shah", source: "QR_SCAN" },
  });

  const [first, second] = await Promise.all([convertRemainingLegacyLeads({ exhibitionId }), convertRemainingLegacyLeads({ exhibitionId })]);
  const reports = [first, second].filter((report) => report !== null);
  assert.equal(reports.reduce((sum, report) => sum + report!.converted, 0), 2, "both leads converted, by one instance");
  assert.equal(reports.reduce((sum, report) => sum + report!.merged, 0), 1);
  const leads = await prisma.eventLead.findMany({ where: { eventId }, include: { interactions: true, followUps: true } });
  assert.equal(leads.length, 2, "the scanned lead joins the visitor's existing Event lead");
  const merged = leads.find((lead) => lead.id === existing.id)!;
  assert.deepEqual(merged.interactions.map((i) => i.note), ["Wants a demo"]);
  assert.equal(merged.followUps.length, 1);
  assert.equal(await convertRemainingLegacyLeads({ exhibitionId }), null, "a restart has nothing left to do");

  await undoLegacyLeadConversion({ exhibitionId });
  const afterUndo = await prisma.eventLead.findUniqueOrThrow({ where: { id: existing.id }, include: { interactions: true, followUps: true } });
  assert.deepEqual([afterUndo.interactions.length, afterUndo.followUps.length], [0, 0], "undo leaves the existing Event lead as it was");
  await prisma.eventLead.delete({ where: { id: existing.id } });
});
