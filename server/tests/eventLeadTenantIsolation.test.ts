import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await stop();
});

async function signup(label: string, userType: "visitor" | "exhibitor" | "organizer" = "exhibitor") {
  const res = await fetch(baseUrl + "/api/auth/signup", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Test-Rate-Limit-Key": "event-lead-isolation-" + label,
    },
    body: JSON.stringify({
      email: "event-lead-isolation-" + label + "-" + ts + "@example.com",
      password: "TestPassword123!",
      fullName: "Event Lead " + label,
      userType,
    }),
  });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));

  const onboarding = await fetch(baseUrl + "/api/onboarding", {
    headers: { Authorization: "Bearer " + body.token },
  });
  assert.equal(onboarding.status, 200);

  return { token: body.token as string, userId: body.user.id as string };
}

async function createSharedEvent(ownerToken: string) {
  const res = await fetch(baseUrl + "/api/exhibitions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + ownerToken },
    body: JSON.stringify({
      name: "Event lead isolation " + ts,
      status: "draft",
      visibility: "public",
      ticketTypes: [],
      stalls: [],
    }),
  });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  assert.ok(body.exhibition?.id);
  assert.ok(body.exhibition?.eventId);
  return { exhibitionId: body.exhibition.id as string, eventId: body.exhibition.eventId as string };
}

test("event leads remain tenant-scoped for exhibitors sharing the same event", async () => {
  const owner = await signup("owner");
  const other = await signup("other");
  const outsider = await signup("outsider");
  const ownerStaff = await signup("owner-staff");
  const eventOrganizer = await signup("event-organizer", "organizer");
  const { exhibitionId, eventId } = await createSharedEvent(eventOrganizer.token);
  // Give the other exhibitor organizer access to a different event as well.
  // Mixed-role users must still remain scoped to their own exhibitor business
  // when accessing an event they do not organize.
  await createSharedEvent(other.token);

  const ownerBusiness = await prisma.exhibitorBusiness.findUnique({ where: { ownerId: owner.userId } });
  const otherBusiness = await prisma.exhibitorBusiness.findUnique({ where: { ownerId: other.userId } });
  const outsiderBusiness = await prisma.exhibitorBusiness.findUnique({ where: { ownerId: outsider.userId } });
  assert.ok(ownerBusiness);
  assert.ok(otherBusiness);
  assert.ok(outsiderBusiness);
  assert.notEqual(ownerBusiness.id, otherBusiness.id);
  assert.notEqual(ownerBusiness.id, outsiderBusiness.id);
  await prisma.exhibitorMembership.create({
    data: {
      userId: ownerStaff.userId,
      exhibitorBusinessId: ownerBusiness.id,
      role: "staff",
      status: "active",
    },
  });

  const ownerParticipation = await prisma.exhibitionExhibitor.create({
    data: { exhibitionId, exhibitorBusinessId: ownerBusiness.id, status: "confirmed" },
  });
  const otherParticipation = await prisma.exhibitionExhibitor.create({
    data: { exhibitionId, exhibitorBusinessId: otherBusiness.id, status: "confirmed" },
  });

  const ownerLead = await prisma.eventLead.create({
    data: {
      eventId,
      exhibitorBusinessId: ownerBusiness.id,
      exhibitionExhibitorId: ownerParticipation.id,
      visitorName: "Owner Visitor",
      source: "MANUAL",
      capturedByUserId: owner.userId,
    },
  });
  const otherLead = await prisma.eventLead.create({
    data: {
      eventId,
      exhibitorBusinessId: otherBusiness.id,
      exhibitionExhibitorId: otherParticipation.id,
      visitorName: "Other Visitor",
      source: "MANUAL",
      capturedByUserId: other.userId,
    },
  });

  const otherList = await fetch(baseUrl + "/api/event-leads?eventId=" + eventId, {
    headers: { Authorization: "Bearer " + other.token },
  });
  assert.equal(otherList.status, 200);
  const listedIds = (await otherList.json()).leads.map((lead: { id: string }) => lead.id);
  assert.deepEqual(listedIds, [otherLead.id]);

  // A mixed-role user who organizes another event must not use that
  // organizer grant to query a different exhibitor's CRM records.
  const crossBusinessList = await fetch(
    baseUrl + "/api/event-leads?exhibitorBusinessId=" + ownerBusiness.id,
    { headers: { Authorization: "Bearer " + other.token } },
  );
  assert.equal(crossBusinessList.status, 200);
  assert.deepEqual((await crossBusinessList.json()).leads, []);

  const crossCreate = await fetch(baseUrl + "/api/event-leads", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + other.token },
    body: JSON.stringify({
      eventId,
      exhibitorBusinessId: ownerBusiness.id,
      visitorName: "Unauthorized mixed-role lead",
      source: "MANUAL",
    }),
  });
  assert.equal(crossCreate.status, 403, "an organizer of a different event must not create leads for another exhibitor");

  const nonParticipantCreate = await fetch(baseUrl + "/api/event-leads", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + eventOrganizer.token },
    body: JSON.stringify({
      eventId,
      exhibitorBusinessId: outsiderBusiness.id,
      visitorName: "Lead for non-participating exhibitor",
      source: "MANUAL",
    }),
  });
  assert.equal(
    nonParticipantCreate.status,
    400,
    "an event organizer must not attach a lead to an exhibitor without confirmed participation in that event",
  );

  const crossDetail = await fetch(baseUrl + "/api/event-leads/" + ownerLead.id, {
    headers: { Authorization: "Bearer " + other.token },
  });
  assert.equal(crossDetail.status, 404);

  const crossUpdate = await fetch(baseUrl + "/api/event-leads/" + ownerLead.id, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + other.token },
    body: JSON.stringify({ status: "QUALIFIED" }),
  });
  assert.equal(crossUpdate.status, 404);

  const crossArchive = await fetch(baseUrl + "/api/event-leads/" + ownerLead.id, {
    method: "DELETE",
    headers: { Authorization: "Bearer " + other.token },
  });
  assert.equal(crossArchive.status, 404);

  const crossInteraction = await fetch(baseUrl + "/api/event-leads/" + ownerLead.id + "/interactions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + other.token },
    body: JSON.stringify({ type: "NOTE", note: "cross-tenant attempt" }),
  });
  assert.equal(crossInteraction.status, 404);

  // Follow-up child routes must apply the same lead tenant boundary as detail and interaction routes.
  const ownerFollowUp = await prisma.eventLeadFollowUp.create({
    data: {
      leadId: ownerLead.id,
      assignedToUserId: owner.userId,
      dueAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      note: "Owner-only follow-up",
    },
  });

  const utcStartOfToday = new Date();
  utcStartOfToday.setUTCHours(0, 0, 0, 0);
  const overdueFollowUp = await prisma.eventLeadFollowUp.create({
    data: {
      leadId: ownerLead.id,
      assignedToUserId: owner.userId,
      dueAt: new Date(utcStartOfToday.getTime() - 60_000),
      note: "Overdue owner task",
    },
  });
  const todayFollowUp = await prisma.eventLeadFollowUp.create({
    data: {
      leadId: ownerLead.id,
      assignedToUserId: owner.userId,
      dueAt: new Date(utcStartOfToday.getTime() + 12 * 60 * 60 * 1000),
      note: "Today's owner task",
    },
  });

  const staffFollowUp = await prisma.eventLeadFollowUp.create({
    data: {
      leadId: ownerLead.id,
      assignedToUserId: ownerStaff.userId,
      dueAt: new Date(Date.now() + 36 * 60 * 60 * 1000),
      note: "Assigned to teammate",
    },
  });

  const otherFollowUp = await prisma.eventLeadFollowUp.create({
    data: {
      leadId: otherLead.id,
      assignedToUserId: other.userId,
      dueAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      note: "Other business follow-up",
    },
  });

  const ownerQueue = await fetch(
    baseUrl + "/api/event-leads/follow-ups?exhibitorBusinessId=" + ownerBusiness.id + "&due=UPCOMING&assignedToMe=true",
    { headers: { Authorization: "Bearer " + owner.token } },
  );
  assert.equal(ownerQueue.status, 200);
  const ownerQueueBody = await ownerQueue.json();
  assert.deepEqual(ownerQueueBody.followUps.map((item: { id: string }) => item.id), [ownerFollowUp.id]);
  assert.equal(ownerQueueBody.pagination.total, 1);

  const crossBusinessQueue = await fetch(
    baseUrl + "/api/event-leads/follow-ups?exhibitorBusinessId=" + ownerBusiness.id,
    { headers: { Authorization: "Bearer " + other.token } },
  );
  assert.equal(crossBusinessQueue.status, 200);
  assert.deepEqual((await crossBusinessQueue.json()).followUps, [], "follow-up queue must not expose another exhibitor's tasks");

  const overdueQueue = await fetch(
    baseUrl + "/api/event-leads/follow-ups?due=OVERDUE&timeZone=UTC",
    { headers: { Authorization: "Bearer " + owner.token } },
  );
  assert.equal(overdueQueue.status, 200);
  assert.deepEqual((await overdueQueue.json()).followUps.map((item: { id: string }) => item.id), [overdueFollowUp.id]);

  const todayQueue = await fetch(
    baseUrl + "/api/event-leads/follow-ups?due=TODAY&timeZone=UTC",
    { headers: { Authorization: "Bearer " + owner.token } },
  );
  assert.equal(todayQueue.status, 200);
  assert.deepEqual((await todayQueue.json()).followUps.map((item: { id: string }) => item.id), [todayFollowUp.id]);

  const ownerAllQueue = await fetch(
    baseUrl + "/api/event-leads/follow-ups?due=ALL",
    { headers: { Authorization: "Bearer " + owner.token } },
  );
  assert.equal(ownerAllQueue.status, 200);
  assert.deepEqual(
    (await ownerAllQueue.json()).followUps.map((item: { id: string }) => item.id),
    [overdueFollowUp.id, todayFollowUp.id, ownerFollowUp.id, staffFollowUp.id],
    "the exhibitor queue must include team tasks, exclude another business, and sort by due date",
  );

  const pagedQueue = await fetch(
    baseUrl + "/api/event-leads/follow-ups?due=ALL&page=1&pageSize=2",
    { headers: { Authorization: "Bearer " + owner.token } },
  );
  assert.equal(pagedQueue.status, 200);
  const pagedQueueBody = await pagedQueue.json();
  assert.equal(pagedQueueBody.followUps.length, 2);
  assert.equal(pagedQueueBody.pagination.total, 4);
  assert.equal(pagedQueueBody.pagination.totalPages, 2);

  const invalidTimeZone = await fetch(
    baseUrl + "/api/event-leads/follow-ups?due=TODAY&timeZone=Not%2FARealZone",
    { headers: { Authorization: "Bearer " + owner.token } },
  );
  assert.equal(invalidTimeZone.status, 400);

  const revisedDueAt = new Date(Date.now() + 72 * 60 * 60 * 1000);
  const updateFollowUp = await fetch(
    baseUrl + "/api/event-leads/" + ownerLead.id + "/follow-ups/" + ownerFollowUp.id,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + owner.token },
      body: JSON.stringify({
        dueAt: revisedDueAt.toISOString(),
        assignedToUserId: owner.userId,
        note: "Rescheduled after customer request",
      }),
    },
  );
  assert.equal(updateFollowUp.status, 200, await updateFollowUp.clone().text());
  const revisedFollowUp = await prisma.eventLeadFollowUp.findUniqueOrThrow({ where: { id: ownerFollowUp.id } });
  assert.equal(revisedFollowUp.dueAt.toISOString(), revisedDueAt.toISOString());
  assert.equal(revisedFollowUp.assignedToUserId, owner.userId);
  assert.equal(revisedFollowUp.note, "Rescheduled after customer request");

  const invalidReassignment = await fetch(
    baseUrl + "/api/event-leads/" + ownerLead.id + "/follow-ups/" + ownerFollowUp.id,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + owner.token },
      body: JSON.stringify({ assignedToUserId: other.userId }),
    },
  );
  assert.equal(invalidReassignment.status, 400, "follow-ups cannot be assigned outside the lead's exhibitor business");

  const crossFollowUpCreate = await fetch(baseUrl + "/api/event-leads/" + ownerLead.id + "/follow-ups", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + other.token },
    body: JSON.stringify({
      assignedToUserId: other.userId,
      dueAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
      note: "cross-tenant attempt",
    }),
  });
  assert.equal(crossFollowUpCreate.status, 404, "another exhibitor must not create a follow-up on this lead");

  const crossFollowUpUpdate = await fetch(
    baseUrl + "/api/event-leads/" + ownerLead.id + "/follow-ups/" + ownerFollowUp.id,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + other.token },
      body: JSON.stringify({ status: "COMPLETED" }),
    },
  );
  assert.equal(crossFollowUpUpdate.status, 404, "another exhibitor must not update a follow-up on this lead");

  const unchangedFollowUp = await prisma.eventLeadFollowUp.findUniqueOrThrow({ where: { id: ownerFollowUp.id } });
  assert.equal(unchangedFollowUp.status, "OPEN", "denied cross-tenant requests must not mutate the owner's follow-up");

  const stillOwnerLead = await prisma.eventLead.findUnique({ where: { id: ownerLead.id } });
  assert.ok(stillOwnerLead);
  assert.equal(stillOwnerLead.status, "NEW");

  await prisma.eventLeadFollowUp.deleteMany({ where: { id: { in: [ownerFollowUp.id, otherFollowUp.id, overdueFollowUp.id, todayFollowUp.id, staffFollowUp.id] } } });
  await prisma.eventLead.deleteMany({ where: { id: { in: [ownerLead.id, otherLead.id] } } });
  await prisma.exhibitionExhibitor.deleteMany({ where: { id: { in: [ownerParticipation.id, otherParticipation.id] } } });
});


test("event lead APIs deny direct access when the LEADS module is disabled", async () => {
  const organizer = await signup("disabled-leads-organizer", "organizer");
  const { eventId } = await createSharedEvent(organizer.token);
  const disabled = await prisma.eventModuleEnablement.updateMany({
    where: { eventId, moduleType: "LEADS" },
    data: { enabled: false },
  });
  assert.equal(disabled.count, 1, "fixture must have a LEADS module enablement to disable");

  const headers = { Authorization: "Bearer " + organizer.token };
  const list = await fetch(baseUrl + "/api/event-leads?eventId=" + eventId, { headers });
  assert.equal(list.status, 200);
  assert.deepEqual((await list.json()).leads, [], "disabled LEADS module must hide event leads");

  const create = await fetch(baseUrl + "/api/event-leads/from-ticket", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({
      eventId,
      ticketId: "disabled-leads-ticket",
      exhibitorBusinessId: "disabled-leads-business",
      visitorName: "Must not be created",
    }),
  });
  assert.equal(create.status, 403, "disabled LEADS module must reject direct lead creation");
  assert.equal(await prisma.eventLead.count({ where: { eventId } }), 0, "rejected lead creation must not persist a lead");
});


test("event lead archive state can only change through the archive endpoint", async () => {
  const organizer = await signup("lead-archive-state-organizer", "organizer");
  const { eventId } = await createSharedEvent(organizer.token);
  const lead = await prisma.eventLead.create({
    data: {
      eventId,
      visitorName: "Archive State Regression Visitor",
      source: "MANUAL",
      capturedByUserId: organizer.userId,
    },
  });
  const headers = {
    Authorization: "Bearer " + organizer.token,
    "Content-Type": "application/json",
  };

  const genericArchive = await fetch(baseUrl + "/api/event-leads/" + lead.id, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ status: "ARCHIVED" }),
  });
  assert.equal(genericArchive.status, 400, "ARCHIVED must use the dedicated archive endpoint");
  const unchanged = await prisma.eventLead.findUniqueOrThrow({ where: { id: lead.id } });
  assert.equal(unchanged.status, "NEW");
  assert.equal(unchanged.archivedAt, null);

  const archive = await fetch(baseUrl + "/api/event-leads/" + lead.id, {
    method: "DELETE",
    headers: { Authorization: "Bearer " + organizer.token },
  });
  assert.equal(archive.status, 200);
  const archived = await prisma.eventLead.findUniqueOrThrow({ where: { id: lead.id } });
  assert.equal(archived.status, "ARCHIVED");
  assert.ok(archived.archivedAt);

  const mutateArchived = await fetch(baseUrl + "/api/event-leads/" + lead.id, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ status: "NEW" }),
  });
  assert.equal(mutateArchived.status, 409, "archived leads must not be changed through generic updates");
  const stillArchived = await prisma.eventLead.findUniqueOrThrow({ where: { id: lead.id } });
  assert.equal(stillArchived.status, "ARCHIVED");
  assert.ok(stillArchived.archivedAt);

  const archivedInteraction = await fetch(baseUrl + "/api/event-leads/" + lead.id + "/interactions", {
    method: "POST",
    headers,
    body: JSON.stringify({ type: "NOTE", note: "Must not append to archived lead" }),
  });
  assert.equal(archivedInteraction.status, 409, "archived leads must reject new interactions");
  assert.equal(await prisma.eventLeadInteraction.count({ where: { leadId: lead.id } }), 0);

  const archivedFollowUp = await fetch(baseUrl + "/api/event-leads/" + lead.id + "/follow-ups", {
    method: "POST",
    headers,
    body: JSON.stringify({
      assignedToUserId: organizer.userId,
      dueAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      note: "Must not append to archived lead",
    }),
  });
  assert.equal(archivedFollowUp.status, 409, "archived leads must reject new follow-ups");
  await prisma.eventLead.deleteMany({ where: { id: lead.id } });
});


test("event lead creation validates visitor account type and prevents identity mismatch", async () => {
  const organizer = await signup("visitor-identity-organizer", "organizer");
  const visitor = await signup("visitor-identity-valid", "visitor");
  const nonVisitor = await signup("visitor-identity-nonvisitor", "organizer");
  const { eventId } = await createSharedEvent(organizer.token);
  const headers = {
    "Content-Type": "application/json",
    Authorization: "Bearer " + organizer.token,
  };

  const valid = await fetch(baseUrl + "/api/event-leads", {
    method: "POST",
    headers,
    body: JSON.stringify({
      eventId,
      visitorUserId: visitor.userId,
      visitorName: "Verified Visitor",
      source: "MANUAL",
    }),
  });
  assert.equal(valid.status, 201, await valid.clone().text());
  const validBody = await valid.json();
  assert.equal(validBody.lead.visitorUserId, visitor.userId);

  const invalidUserType = await fetch(baseUrl + "/api/event-leads", {
    method: "POST",
    headers,
    body: JSON.stringify({
      eventId,
      visitorUserId: nonVisitor.userId,
      visitorName: "Organizer Misrepresented as Visitor",
      source: "MANUAL",
    }),
  });
  assert.equal(invalidUserType.status, 400);
  assert.match((await invalidUserType.json()).error, /existing visitor user/i);

  const missingUser = await fetch(baseUrl + "/api/event-leads", {
    method: "POST",
    headers,
    body: JSON.stringify({
      eventId,
      visitorUserId: "missing-visitor-user-id",
      visitorName: "Unknown Visitor",
      source: "MANUAL",
    }),
  });
  assert.equal(missingUser.status, 400);
  assert.equal(await prisma.eventLead.count({ where: { eventId } }), 1, "invalid visitor identities must not create leads");
  await prisma.eventLead.deleteMany({ where: { eventId } });
});


test("typing the same visitor's email or phone twice does not create a second lead", async () => {
  const organizer = await signup("manual-duplicate-organizer", "organizer");
  const { eventId } = await createSharedEvent(organizer.token);
  const headers = { "Content-Type": "application/json", Authorization: "Bearer " + organizer.token };
  const create = (body: Record<string, unknown>) => fetch(baseUrl + "/api/event-leads", {
    method: "POST", headers, body: JSON.stringify({ eventId, source: "MANUAL", ...body }),
  });

  const first = await create({ visitorName: "Asha Rao", visitorEmail: "Asha.Rao@Example.com", visitorPhone: "+919800000001" });
  assert.equal(first.status, 201, await first.clone().text());

  const sameEmail = await create({ visitorName: "Asha R", visitorEmail: "asha.rao@example.com" });
  assert.equal(sameEmail.status, 409);
  assert.match((await sameEmail.json()).error, /already in your leads/i);

  const samePhone = await create({ visitorName: "Asha again", visitorPhone: "+919800000001" });
  assert.equal(samePhone.status, 409);

  const someoneElse = await create({ visitorName: "Ravi Menon", visitorEmail: "ravi@example.com", visitorPhone: "+919800000002" });
  assert.equal(someoneElse.status, 201, await someoneElse.clone().text());
  assert.equal(await prisma.eventLead.count({ where: { eventId } }), 2);
  await prisma.eventLead.deleteMany({ where: { eventId } });
});

test("exhibitor staff can view leads but cannot access lead management routes", async () => {
  const owner = await signup("staff-boundary-owner");
  const staff = await signup("staff-boundary-staff");
  const organizer = await signup("staff-boundary-organizer", "organizer");
  const { exhibitionId, eventId } = await createSharedEvent(organizer.token);
  const business = await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { ownerId: owner.userId } });
  const participation = await prisma.exhibitionExhibitor.create({
    data: { exhibitionId, exhibitorBusinessId: business.id, status: "confirmed" },
  });
  await prisma.exhibitorMembership.create({
    data: { userId: staff.userId, exhibitorBusinessId: business.id, role: "staff", status: "active" },
  });
  const lead = await prisma.eventLead.create({
    data: {
      eventId,
      exhibitorBusinessId: business.id,
      exhibitionExhibitorId: participation.id,
      visitorName: "Staff Boundary Visitor",
      source: "MANUAL",
      capturedByUserId: owner.userId,
    },
  });
  const headers = { Authorization: "Bearer " + staff.token, "Content-Type": "application/json" };

  const list = await fetch(baseUrl + "/api/event-leads?eventId=" + eventId, { headers });
  assert.equal(list.status, 200);
  assert.equal((await list.json()).leads[0].id, lead.id);

  const update = await fetch(baseUrl + "/api/event-leads/" + lead.id, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ status: "QUALIFIED" }),
  });
  assert.equal(update.status, 404, "staff must not gain lead:manage through lead:capture");

  const archive = await fetch(baseUrl + "/api/event-leads/" + lead.id, {
    method: "DELETE",
    headers,
  });
  assert.equal(archive.status, 404, "staff must not archive leads");

  const interaction = await fetch(baseUrl + "/api/event-leads/" + lead.id + "/interactions", {
    method: "POST",
    headers,
    body: JSON.stringify({ type: "NOTE", note: "Staff must not manage lead history" }),
  });
  assert.equal(interaction.status, 404, "staff must not append managed interactions");

  const unchanged = await prisma.eventLead.findUniqueOrThrow({ where: { id: lead.id } });
  assert.equal(unchanged.status, "NEW");
  assert.equal(await prisma.eventLeadInteraction.count({ where: { leadId: lead.id } }), 0);

  await prisma.eventLead.deleteMany({ where: { id: lead.id } });
  await prisma.exhibitionExhibitor.deleteMany({ where: { id: participation.id } });
  await prisma.exhibitorMembership.deleteMany({ where: { userId: staff.userId, exhibitorBusinessId: business.id } });
});


test("Event Lead management writes revalidate exhibitor membership inside their transactions", async () => {
  const owner = await signup("transactional-lead-owner");
  const organizer = await signup("transactional-lead-organizer", "organizer");
  const { exhibitionId, eventId } = await createSharedEvent(organizer.token);
  const business = await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { ownerId: owner.userId } });
  const participation = await prisma.exhibitionExhibitor.create({
    data: { exhibitionId, exhibitorBusinessId: business.id, status: "confirmed" },
  });
  const membership = await prisma.exhibitorMembership.findFirstOrThrow({
    where: { userId: owner.userId, exhibitorBusinessId: business.id },
  });
  const lead = await prisma.eventLead.create({
    data: {
      eventId,
      exhibitorBusinessId: business.id,
      exhibitionExhibitorId: participation.id,
      visitorName: "Transactional Authorization Visitor",
      source: "MANUAL",
      capturedByUserId: owner.userId,
    },
  });

  const client = prisma as unknown as { $transaction: typeof prisma.$transaction };
  const originalTransaction = client.$transaction;
  client.$transaction = (async (...args: unknown[]) => {
    await prisma.exhibitorMembership.update({ where: { id: membership.id }, data: { role: "staff" } });
    return (originalTransaction as (...inner: unknown[]) => Promise<unknown>).apply(prisma, args);
  }) as typeof client.$transaction;

  try {
    const deniedUpdate = await fetch(baseUrl + "/api/event-leads/" + lead.id, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + owner.token },
      body: JSON.stringify({ status: "QUALIFIED" }),
    });
    assert.equal(deniedUpdate.status, 404, await deniedUpdate.text());
    const unchanged = await prisma.eventLead.findUniqueOrThrow({ where: { id: lead.id } });
    assert.equal(unchanged.status, "NEW");
  } finally {
    client.$transaction = originalTransaction;
    await prisma.exhibitorMembership.update({ where: { id: membership.id }, data: { role: "owner" } });
  }

  client.$transaction = (async (...args: unknown[]) => {
    await prisma.exhibitorMembership.update({ where: { id: membership.id }, data: { role: "staff" } });
    return (originalTransaction as (...inner: unknown[]) => Promise<unknown>).apply(prisma, args);
  }) as typeof client.$transaction;
  try {
    const before = await prisma.eventLead.count({ where: { eventId } });
    const deniedCreate = await fetch(baseUrl + "/api/event-leads", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + owner.token },
      body: JSON.stringify({
        eventId,
        exhibitorBusinessId: business.id,
        visitorName: "Must Not Be Created",
        source: "MANUAL",
      }),
    });
    assert.equal(deniedCreate.status, 403, await deniedCreate.text());
    assert.equal(await prisma.eventLead.count({ where: { eventId } }), before);
  } finally {
    client.$transaction = originalTransaction;
    await prisma.exhibitorMembership.update({ where: { id: membership.id }, data: { role: "owner" } });
  }

  await prisma.eventLead.deleteMany({ where: { id: lead.id } });
  await prisma.exhibitionExhibitor.deleteMany({ where: { id: participation.id } });
});


test("event lead analytics are restricted to the authenticated exhibitor business", async () => {
  const owner = await signup("analytics-owner");
  const other = await signup("analytics-other");
  const organizer = await signup("analytics-organizer", "organizer");
  const { exhibitionId, eventId } = await createSharedEvent(organizer.token);
  const ownerBusiness = await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { ownerId: owner.userId } });
  const otherBusiness = await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { ownerId: other.userId } });
  const ownerParticipation = await prisma.exhibitionExhibitor.create({
    data: { exhibitionId, exhibitorBusinessId: ownerBusiness.id, status: "confirmed" },
  });
  const otherParticipation = await prisma.exhibitionExhibitor.create({
    data: { exhibitionId, exhibitorBusinessId: otherBusiness.id, status: "confirmed" },
  });
  await prisma.eventLead.createMany({
    data: [
      { eventId, exhibitorBusinessId: ownerBusiness.id, exhibitionExhibitorId: ownerParticipation.id, visitorName: "Owner new", source: "MANUAL", status: "NEW", capturedByUserId: owner.userId },
      { eventId, exhibitorBusinessId: ownerBusiness.id, exhibitionExhibitorId: ownerParticipation.id, visitorName: "Owner converted", source: "MANUAL", status: "CONVERTED", capturedByUserId: owner.userId },
      { eventId, exhibitorBusinessId: otherBusiness.id, exhibitionExhibitorId: otherParticipation.id, visitorName: "Other converted", source: "MANUAL", status: "CONVERTED", capturedByUserId: other.userId },
    ],
  });

  const response = await fetch(baseUrl + "/api/event-leads/analytics", {
    headers: { Authorization: "Bearer " + owner.token },
  });
  assert.equal(response.status, 200);
  const analytics = await response.json();
  assert.equal(analytics.totalLeads, 2);
  assert.equal(analytics.newLeads, 1);
  assert.equal(analytics.convertedLeads, 1);
  assert.equal(analytics.conversionRate, 0.5);

  const exported = await fetch(baseUrl + "/api/event-leads/export", {
    headers: { Authorization: "Bearer " + owner.token },
  });
  assert.equal(exported.status, 200);
  const csv = await exported.text();
  assert.match(csv, /Owner new/);
  assert.match(csv, /Owner converted/);
  assert.doesNotMatch(csv, /Other converted/, "event lead exports must not include another exhibitor's visitors");

  const crossBusiness = await fetch(
    baseUrl + "/api/event-leads/analytics?exhibitorBusinessId=" + otherBusiness.id,
    { headers: { Authorization: "Bearer " + owner.token } },
  );
  assert.equal(crossBusiness.status, 403);

  await prisma.eventLead.deleteMany({ where: { eventId, exhibitorBusinessId: { in: [ownerBusiness.id, otherBusiness.id] } } });
  await prisma.exhibitionExhibitor.deleteMany({ where: { id: { in: [ownerParticipation.id, otherParticipation.id] } } });
});

test("event lead analytics return empty metrics, not 403, for an exhibitor with no Universal Event participation yet", async () => {
  const newcomer = await signup("analytics-newcomer");
  const stranger = await signup("analytics-stranger");
  const strangerBusiness = await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { ownerId: stranger.userId } });

  const own = await fetch(baseUrl + "/api/event-leads/analytics", { headers: { Authorization: "Bearer " + newcomer.token } });
  assert.equal(own.status, 200);
  const body = await own.json();
  assert.equal(body.totalLeads, 0);
  assert.equal(body.followUpsDue, 0);
  assert.equal(body.conversionRate, 0);

  // Authorization is still enforced: asking for someone else's business remains forbidden.
  const foreign = await fetch(baseUrl + "/api/event-leads/analytics?exhibitorBusinessId=" + strangerBusiness.id, {
    headers: { Authorization: "Bearer " + newcomer.token },
  });
  assert.equal(foreign.status, 403);
});
