import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { applyAsExhibitor, bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const eventIds: string[] = [];
const userIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await prisma.eventLead.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.organizerMembership.deleteMany({ where: { userId: { in: userIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
  } catch (error) {
    console.error("leads overview cleanup failed", error);
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

type Row = { id: string; source: string; eventName: string; exhibitorName: string | null; name: string | null; email: string | null; status: string; priority: string };
type Overview = { events: { value: string }[]; counts: Record<string, number>; total: number; page: number; pageSize: number; leads: Row[] };

const get = async (token: string, path: string) => {
  const res = await fetch(`${baseUrl}/api/organizer/leads${path}`, { headers: { Authorization: `Bearer ${token}` } });
  return { status: res.status, res };
};
const overview = async (token: string, query = "") => {
  const { status, res } = await get(token, `/overview${query}`);
  return { status, body: (await res.json()) as Overview };
};

async function setup(label: string) {
  const owner = await bootstrapOrganizer(baseUrl, `leads-${label}`, ts);
  organizerIds.push(owner.organizerId);
  // An exhibitor at the exhibition captured a lead: an Event lead on the exhibition's linked event.
  const exhibitor = await applyAsExhibitor(baseUrl, owner.firstExhibitionId, `leads-exhibitor-${label}`, ts);
  const { eventId: exhibitionEventId } = await prisma.exhibition.findUniqueOrThrow({ where: { id: owner.firstExhibitionId }, select: { eventId: true } });
  assert.ok(exhibitionEventId, "the exhibition has its linked event");
  const participation = await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: exhibitor.participationId }, select: { exhibitorBusinessId: true } });
  await prisma.eventLead.create({
    data: { eventId: exhibitionEventId, exhibitorBusinessId: participation.exhibitorBusinessId, exhibitionExhibitorId: exhibitor.participationId, visitorName: `Booth Visitor ${label}`, visitorEmail: `booth-${label}-${ts}@example.com`, status: "CONTACTED" },
  });
  // A conference's exhibitor captured leads through event lead capture.
  const created = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${owner.token}` },
    body: JSON.stringify({ eventType: "CONFERENCE", title: `Leads conf ${label} ${ts}`, status: "DRAFT", visibility: "public", venue: "Hall", city: "Pune", startDate: "2027-06-01", endDate: "2027-06-02" }),
  }).then((r) => r.json());
  const eventId = created.event.id as string;
  eventIds.push(eventId);
  const fresh = await prisma.eventLead.create({
    data: { eventId, exhibitorBusinessId: participation.exhibitorBusinessId, visitorName: `Conf Visitor ${label}`, visitorEmail: `conf-${label}-${ts}@example.com`, companyName: "=CMD()", status: "NEW", priority: "HIGH" },
  });
  await prisma.eventLead.create({ data: { eventId, visitorName: `Converted ${label}`, status: "CONVERTED" } });
  await prisma.eventLead.create({ data: { eventId, visitorName: `Archived ${label}`, status: "ARCHIVED", archivedAt: new Date() } });
  return { owner, eventId, freshLeadId: fresh.id };
}

test("lists exhibition and conference leads together, with tiles, filters and paging", async () => {
  const { owner, eventId } = await setup("mix");
  const { status, body } = await overview(owner.token);
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(body.counts, { all: 3, new: 1, in_progress: 1, converted: 1, lost: 0 }, "archived leads are left out");
  assert.equal(body.pageSize, 25);
  const booth = body.leads.find((lead) => lead.name === "Booth Visitor mix");
  assert.equal(booth?.source, "event_lead", "every lead is an Event lead now");
  assert.equal(booth?.status, "contacted");
  assert.ok(booth?.exhibitorName !== undefined);
  const conf = body.leads.find((lead) => lead.name === "Conf Visitor mix");
  assert.equal(conf?.source, "event_lead");
  assert.equal(conf?.status, "new");
  assert.equal(conf?.priority, "high");
  assert.ok(body.events.some((option) => option.value === `event:${eventId}`));

  const onlyConf = await overview(owner.token, `?event=event:${eventId}`);
  assert.equal(onlyConf.body.counts.all, 2);
  const onlyExhibition = await overview(owner.token, `?event=exhibition:${owner.firstExhibitionId}`);
  assert.deepEqual(onlyExhibition.body.leads.map((lead) => lead.name), ["Booth Visitor mix"]);
  const inProgress = await overview(owner.token, "?view=in_progress");
  assert.deepEqual(inProgress.body.leads.map((lead) => lead.name), ["Booth Visitor mix"]);
  assert.equal(inProgress.body.counts.all, 3, "tiles ignore the selected tile");
  const searched = await overview(owner.token, `?search=${encodeURIComponent(`conf-mix-${ts}`)}`);
  assert.equal(searched.body.total, 1);
  const wildcard = await overview(owner.token, `?search=${encodeURIComponent("%")}`);
  assert.equal(wildcard.body.total, 0, "% is searched literally");
  const bad = await overview(owner.token, "?event=nonsense");
  assert.equal(bad.status, 400);
});

test("event lead detail, a safe export, and no access for other organizers", async () => {
  const { owner, eventId, freshLeadId } = await setup("detail");
  const detail = await get(owner.token, `/event/${freshLeadId}`);
  assert.equal(detail.status, 200);
  const lead = (await detail.res.json()).lead;
  assert.equal(lead.visitorName, "Conf Visitor detail");
  assert.equal(lead.status, "new");
  assert.equal(lead.exhibitionExhibitor.exhibition.name, `Leads conf detail ${ts}`);

  const exported = await get(owner.token, `/overview/export?event=event:${eventId}&view=new`);
  assert.equal(exported.status, 200);
  const lines = (await exported.res.text()).replace(new RegExp("^" + String.fromCharCode(0xfeff)), "").trim().split("\n");
  assert.equal(lines.length, 2);
  assert.ok(lines[1].includes("\"'=CMD()\""), `formula is neutralised: ${lines[1]}`);

  const other = await bootstrapOrganizer(baseUrl, "leads-other", ts);
  organizerIds.push(other.organizerId);
  const theirs = await overview(other.token);
  assert.equal(theirs.status, 200);
  assert.equal(theirs.body.total, 0);
  assert.equal((await get(other.token, `/event/${freshLeadId}`)).status, 404);
  const pointed = await overview(other.token, `?event=event:${eventId}`);
  assert.equal(pointed.body.total, 0);
});

test("needs sign-in", async () => {
  const res = await fetch(`${baseUrl}/api/organizer/leads/overview`);
  assert.equal(res.status, 401);
});
