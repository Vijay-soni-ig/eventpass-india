import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, applyAsExhibitor, cleanupOrganizers } from "./helpers/entitlementFixtures";

// Lead analytics must count the same leads as the Leads list: every Event lead, an exhibition's (on its linked
// event) and a standalone event's alike.

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const eventLeadIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await prisma.eventLead.deleteMany({ where: { id: { in: eventLeadIds } } });
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

test("lead analytics counts the same leads as the Leads list and filters by event", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "lead-analytics-all", ts);
  organizerIds.push(owner.organizerId);

  // An exhibition lead (converted): an Event lead on the exhibition's linked event.
  const exhibitor = await applyAsExhibitor(baseUrl, owner.firstExhibitionId, "lead-analytics-x", ts);
  const participation = await prisma.exhibitionExhibitor.update({ where: { id: exhibitor.participationId }, data: { status: "confirmed" } });
  const { eventId: exhibitionEventId } = await prisma.exhibition.findUniqueOrThrow({ where: { id: owner.firstExhibitionId }, select: { eventId: true } });
  assert.ok(exhibitionEventId, "the exhibition has its linked event");
  const exhibitionLead = await prisma.eventLead.create({
    data: { eventId: exhibitionEventId, exhibitorBusinessId: participation.exhibitorBusinessId, exhibitionExhibitorId: participation.id, visitorName: "Exhibition Lead", status: "CONVERTED", capturedByUserId: exhibitor.userId },
  });
  eventLeadIds.push(exhibitionLead.id);

  // A standalone conference with two event leads (one qualified, one lost) and an archived one that must not count.
  const created = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${owner.token}` },
    body: JSON.stringify({ title: `Lead Analytics Conference ${ts}`, eventType: "CONFERENCE", status: "DRAFT" }),
  }).then((r) => r.json());
  const eventId = (created.event?.id ?? created.id) as string;
  for (const [name, status, archived] of [["Qualified Lead", "QUALIFIED", false], ["Lost Lead", "LOST", false], ["Archived Lead", "NEW", true]] as const) {
    const lead = await prisma.eventLead.create({
      data: { eventId, exhibitorBusinessId: participation.exhibitorBusinessId, visitorName: name, status, archivedAt: archived ? new Date() : null },
    });
    eventLeadIds.push(lead.id);
  }

  const get = async (query = "") => {
    const res = await fetch(`${baseUrl}/api/organizer/leads/analytics${query}`, { headers: { Authorization: `Bearer ${owner.token}` } });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    return body;
  };

  const all = await get();
  assert.equal(all.totalLeads, 3, "the exhibition lead and two live event leads; the archived one is left out");
  assert.deepEqual(all.byStatus, { converted: 1, qualified: 1, lost: 1 });
  assert.equal(all.conversionRate, 0.5, "1 converted of 2 won or lost");
  assert.equal(all.byExhibitor.length, 1);
  assert.equal(all.byExhibitor[0].count, 3, "one exhibitor captured all three");
  assert.ok(all.events.some((option: { value: string }) => option.value === `event:${eventId}`), "the event picker lists the conference");

  // The Leads list counts the same total.
  const list = await fetch(`${baseUrl}/api/organizer/leads/overview`, { headers: { Authorization: `Bearer ${owner.token}` } }).then((r) => r.json());
  assert.equal(list.counts.all, all.totalLeads);

  const conference = await get(`?event=${encodeURIComponent(`event:${eventId}`)}`);
  assert.equal(conference.totalLeads, 2);
  const exhibition = await get(`?exhibitionId=${owner.firstExhibitionId}`);
  assert.equal(exhibition.totalLeads, 1, "the older ?exhibitionId= filter still works");
  assert.equal((await fetch(`${baseUrl}/api/organizer/leads/analytics?event=nonsense`, { headers: { Authorization: `Bearer ${owner.token}` } })).status, 400);
});
