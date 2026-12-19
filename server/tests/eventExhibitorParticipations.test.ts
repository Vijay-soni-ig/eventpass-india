import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const userIds: string[] = [];
let standaloneEventId: string | undefined;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    if (standaloneEventId) await prisma.event.deleteMany({ where: { id: standaloneEventId } });
    await cleanupOrganizers(organizerIds);
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

async function signup(label: string, userType = "exhibitor", companyName?: string) {
  const response = await fetch(baseUrl + "/api/auth/signup", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Test-Rate-Limit-Key": "event-exhibitor-participation-" + label,
    },
    body: JSON.stringify({
      email: "event-exhibitor-participation-" + label + "-" + ts + "@example.com",
      password: "TestPassword123!",
      fullName: "Event Exhibitor " + label,
      userType,
      ...(companyName ? { companyName } : {}),
    }),
  });
  const body = await response.json();
  assert.equal(response.status, 201, JSON.stringify(body));
  userIds.push(body.user.id);
  return { token: body.token as string, userId: body.user.id as string };
}

test("standalone Event exhibitor applications are tenant-scoped, reviewable, idempotent and withdrawable", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "event-native-exhibitor", ts);
  organizerIds.push(organizer.organizerId);

  const event = await prisma.event.create({
    data: {
      organizerId: organizer.organizerId,
      ownerId: organizer.userId,
      title: "Event-native exhibitor " + ts,
      eventType: "CONFERENCE",
      status: "PUBLISHED",
      visibility: "public",
      startDate: new Date("2027-06-01T00:00:00.000Z"),
      endDate: new Date("2027-06-02T00:00:00.000Z"),
      venue: "Test Venue",
      city: "Test City",
    },
    select: { id: true },
  });
  standaloneEventId = event.id;

  const enableModule = await fetch(baseUrl + "/api/events/" + event.id + "/modules/EXHIBITORS", {
    method: "PUT",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + organizer.token },
    body: JSON.stringify({ enabled: true }),
  });
  assert.equal(enableModule.status, 200, await enableModule.text());

  const visitor = await signup("visitor", "visitor");
  const visitorApply = await fetch(baseUrl + "/api/event-exhibitor-participations", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + visitor.token },
    body: JSON.stringify({ eventId: event.id }),
  });
  assert.equal(visitorApply.status, 403, "visitor accounts must not bootstrap exhibitor businesses through Event applications");
  assert.equal(await prisma.exhibitorBusiness.count({ where: { ownerId: visitor.userId } }), 0);

  const applicant = await signup("applicant", "exhibitor", "Event Exhibitor Applicant Co");
  const submitApplication = () => fetch(baseUrl + "/api/event-exhibitor-participations", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + applicant.token },
    body: JSON.stringify({ eventId: event.id, applicationNote: "We manufacture premium event accessories." }),
  });
  const [applicationA, applicationB] = await Promise.all([submitApplication(), submitApplication()]);
  const [bodyA, bodyB] = await Promise.all([applicationA.json(), applicationB.json()]);
  const statuses = [applicationA.status, applicationB.status].sort();
  assert.deepEqual(statuses, [200, 201], JSON.stringify({ bodyA, bodyB }));
  const applicationBody = applicationA.status === 201 ? bodyA : bodyB;
  const duplicateBody = applicationA.status === 200 ? bodyA : bodyB;
  assert.equal(applicationBody.participation.status, "APPLIED");
  const participationId = applicationBody.participation.id as string;
  assert.equal(duplicateBody.duplicate, true);
  assert.equal(duplicateBody.participation.id, participationId);

  const suspendedOrganizerApplicant = await signup("suspended-organizer");
  await prisma.organizer.update({ where: { id: organizer.organizerId }, data: { suspended: true } });
  try {
    const suspendedOrganizerApplication = await fetch(baseUrl + "/api/event-exhibitor-participations", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + suspendedOrganizerApplicant.token },
      body: JSON.stringify({ eventId: event.id }),
    });
    assert.equal(suspendedOrganizerApplication.status, 404, "a suspended organizer's Event must not accept new applications");
    assert.equal(await prisma.exhibitorBusiness.count({ where: { ownerId: suspendedOrganizerApplicant.userId } }), 0,
      "a rejected suspended-organizer application must not bootstrap an exhibitor business");
    assert.equal(await prisma.eventExhibitorParticipation.count({ where: { eventId: event.id } }), 1,
      "a suspended organizer's Event must not gain a new participation");
  } finally {
    await prisma.organizer.update({ where: { id: organizer.organizerId }, data: { suspended: false } });
  }

  const mine = await fetch(baseUrl + "/api/event-exhibitor-participations/mine", {
    headers: { Authorization: "Bearer " + applicant.token },
  });
  const mineBody = await mine.json();
  assert.equal(mine.status, 200, JSON.stringify(mineBody));
  assert.equal(mineBody.participations.length, 1);
  assert.equal(mineBody.participations[0].id, participationId);

  const organizerList = await fetch(baseUrl + "/api/event-exhibitor-participations/events/" + event.id, {
    headers: { Authorization: "Bearer " + organizer.token },
  });
  const organizerListBody = await organizerList.json();
  assert.equal(organizerList.status, 200, JSON.stringify(organizerListBody));
  assert.equal(organizerListBody.participations.length, 1);
  assert.equal(organizerListBody.participations[0].business.id, mineBody.participations[0].exhibitorBusinessId);

  const outsider = await signup("outsider");
  const outsiderList = await fetch(baseUrl + "/api/event-exhibitor-participations/events/" + event.id, {
    headers: { Authorization: "Bearer " + outsider.token },
  });
  assert.equal(outsiderList.status, 404, "a non-member must not enumerate another organizer's applications");

  const review = await fetch(baseUrl + "/api/event-exhibitor-participations/events/" + event.id + "/" + participationId + "/review", {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + organizer.token },
    body: JSON.stringify({ status: "CONFIRMED", reviewNote: "Approved for this event." }),
  });
  const reviewBody = await review.json();
  assert.equal(review.status, 200, JSON.stringify(reviewBody));
  assert.equal(reviewBody.participation.status, "CONFIRMED");

  const repeatedReview = await fetch(baseUrl + "/api/event-exhibitor-participations/events/" + event.id + "/" + participationId + "/review", {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + organizer.token },
    body: JSON.stringify({ status: "CONFIRMED" }),
  });
  assert.equal(repeatedReview.status, 200);
  assert.equal((await repeatedReview.json()).duplicate, true);

  // A separate application verifies explicit rejection and its terminal-state rules.
  const rejectedApplicant = await signup("rejected-applicant", "exhibitor", "Rejected Applicant Co");
  const rejectedApply = await fetch(baseUrl + "/api/event-exhibitor-participations", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + rejectedApplicant.token },
    body: JSON.stringify({ eventId: event.id, applicationNote: "Application used to verify rejection." }),
  });
  const rejectedApplyBody = await rejectedApply.json();
  assert.equal(rejectedApply.status, 201, JSON.stringify(rejectedApplyBody));
  const rejectedParticipationId = rejectedApplyBody.participation.id as string;

  const rejectReview = await fetch(baseUrl + "/api/event-exhibitor-participations/events/" + event.id + "/" + rejectedParticipationId + "/review", {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + organizer.token },
    body: JSON.stringify({ status: "REJECTED", reviewNote: "Application does not meet this event's criteria." }),
  });
  const rejectReviewBody = await rejectReview.json();
  assert.equal(rejectReview.status, 200, JSON.stringify(rejectReviewBody));
  assert.equal(rejectReviewBody.participation.status, "REJECTED");
  assert.equal(rejectReviewBody.participation.reviewNote, "Application does not meet this event's criteria.");

  const rejectedMine = await fetch(baseUrl + "/api/event-exhibitor-participations/mine", {
    headers: { Authorization: "Bearer " + rejectedApplicant.token },
  });
  const rejectedMineBody = await rejectedMine.json();
  assert.equal(rejectedMine.status, 200, JSON.stringify(rejectedMineBody));
  assert.equal(rejectedMineBody.participations.find((item: { id: string }) => item.id === rejectedParticipationId)?.status, "REJECTED");

  const rejectedWithdraw = await fetch(baseUrl + "/api/event-exhibitor-participations/" + rejectedParticipationId + "/withdraw", {
    method: "PATCH",
    headers: { Authorization: "Bearer " + rejectedApplicant.token },
  });
  assert.equal(rejectedWithdraw.status, 409, "a rejected application must not be withdrawable");

  // Concurrent opposite review decisions for the same application must produce one winner.
  const concurrentApplicant = await signup("concurrent-review-applicant", "exhibitor", "Concurrent Review Applicant Co");
  const concurrentApply = await fetch(baseUrl + "/api/event-exhibitor-participations", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + concurrentApplicant.token },
    body: JSON.stringify({ eventId: event.id }),
  });
  const concurrentApplyBody = await concurrentApply.json();
  assert.equal(concurrentApply.status, 201, JSON.stringify(concurrentApplyBody));
  const concurrentParticipationId = concurrentApplyBody.participation.id as string;

  const reviewRequest = (status: "CONFIRMED" | "REJECTED") => fetch(
    baseUrl + "/api/event-exhibitor-participations/events/" + event.id + "/" + concurrentParticipationId + "/review",
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + organizer.token },
      body: JSON.stringify({ status, reviewNote: "Concurrent review regression." }),
    },
  );
  const [confirmRace, rejectRace] = await Promise.all([
    reviewRequest("CONFIRMED"),
    reviewRequest("REJECTED"),
  ]);
  const [confirmRaceBody, rejectRaceBody] = await Promise.all([confirmRace.json(), rejectRace.json()]);
  assert.deepEqual([confirmRace.status, rejectRace.status].sort(), [200, 409],
    JSON.stringify({ confirmRaceBody, rejectRaceBody }));
  const persistedRace = await prisma.eventExhibitorParticipation.findUniqueOrThrow({
    where: { id: concurrentParticipationId },
    select: { status: true },
  });
  const winningStatus = confirmRace.status === 200 ? "CONFIRMED" : "REJECTED";
  assert.equal(persistedRace.status, winningStatus, "the persisted state must match the only successful review response");
  assert.equal(await prisma.eventExhibitorParticipation.count({
    where: { eventId: event.id, exhibitorBusinessId: concurrentApplyBody.participation.exhibitorBusinessId },
  }), 1, "concurrent review must not create duplicate participation rows");

  const withdraw = await fetch(baseUrl + "/api/event-exhibitor-participations/" + participationId + "/withdraw", {
    method: "PATCH",
    headers: { Authorization: "Bearer " + applicant.token },
  });
  const withdrawBody = await withdraw.json();
  assert.equal(withdraw.status, 200, JSON.stringify(withdrawBody));
  assert.equal(withdrawBody.participation.status, "WITHDRAWN");

  const repeatedWithdraw = await fetch(baseUrl + "/api/event-exhibitor-participations/" + participationId + "/withdraw", {
    method: "PATCH",
    headers: { Authorization: "Bearer " + applicant.token },
  });
  assert.equal(repeatedWithdraw.status, 200);
  assert.equal((await repeatedWithdraw.json()).duplicate, true);

  const outsiderWithdraw = await fetch(baseUrl + "/api/event-exhibitor-participations/" + participationId + "/withdraw", {
    method: "PATCH",
    headers: { Authorization: "Bearer " + outsider.token },
  });
  assert.equal(outsiderWithdraw.status, 404, "another business must not withdraw this participation");

  const applicantBusiness = await prisma.exhibitorBusiness.findUniqueOrThrow({
    where: { ownerId: applicant.userId },
    select: { id: true },
  });

  const adminLogin = await fetch(baseUrl + "/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "platform.admin@eventpass.test", password: "DevPassword123!" }),
  });
  const adminBody = await adminLogin.json();
  assert.equal(adminLogin.status, 200, JSON.stringify(adminBody));
  const adminApply = await fetch(baseUrl + "/api/event-exhibitor-participations", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + adminBody.token,
      "X-Exhibitor-Business-Id": applicantBusiness.id,
    },
    body: JSON.stringify({ eventId: event.id }),
  });
  assert.equal(adminApply.status, 404, "platform admin must not impersonate an exhibitor business");
  const adminMine = await fetch(baseUrl + "/api/event-exhibitor-participations/mine", {
    headers: { Authorization: "Bearer " + adminBody.token },
  });
  assert.equal(adminMine.status, 200);
  assert.deepEqual((await adminMine.json()).participations, [], "platform admin must not enumerate all exhibitor businesses through /mine");
  const staff = await signup("staff");
  await prisma.exhibitorMembership.create({
    data: { userId: staff.userId, exhibitorBusinessId: applicantBusiness.id, role: "staff", status: "active" },
  });
  const staffApply = await fetch(baseUrl + "/api/event-exhibitor-participations", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + staff.token },
    body: JSON.stringify({ eventId: event.id }),
  });
  assert.equal(staffApply.status, 403, "staff without manage permission must not submit applications");

  const linkedExhibition = await prisma.exhibition.findUniqueOrThrow({
    where: { id: organizer.firstExhibitionId },
    select: { id: true, eventId: true },
  });
  assert.ok(linkedExhibition.eventId);
  const linkedEventApply = await fetch(baseUrl + "/api/event-exhibitor-participations", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + outsider.token },
    body: JSON.stringify({ eventId: linkedExhibition.eventId }),
  });
  assert.equal(linkedEventApply.status, 404, "linked Exhibitions must continue using the legacy participation workflow");

  const disableModule = await fetch(baseUrl + "/api/events/" + event.id + "/modules/EXHIBITORS", {
    method: "PUT",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + organizer.token },
    body: JSON.stringify({ enabled: false }),
  });
  assert.equal(disableModule.status, 200, await disableModule.text());
  const blockedAfterDisable = await fetch(baseUrl + "/api/event-exhibitor-participations", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + outsider.token },
    body: JSON.stringify({ eventId: event.id }),
  });
  assert.equal(blockedAfterDisable.status, 404, "disabled EXHIBITORS module must block new applications");
});
