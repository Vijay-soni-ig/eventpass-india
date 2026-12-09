import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, applyAsExhibitor, cleanupOrganizers } from "./helpers/entitlementFixtures";

// An organizer can say why an exhibition application was not approved. The exhibitor sees the
// note on their bookings and in the notification, the same as standalone event applications.

let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

test("a rejection note is stored, returned to the exhibitor and included in their notification", async () => {
  const ts = Date.now();
  const { organizerId, token, firstExhibitionId } = await bootstrapOrganizer(baseUrl, "review-note", ts);
  organizerIds.push(organizerId);
  const exhibitor = await applyAsExhibitor(baseUrl, firstExhibitionId, "review-note-exhibitor", ts);

  const tooLong = await fetch(`${baseUrl}/api/exhibitions/${firstExhibitionId}/exhibitors/${exhibitor.participationId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ status: "rejected", reviewNote: "x".repeat(501) }),
  });
  assert.equal(tooLong.status, 400);

  const note = "All food and beverage spaces are already allocated.";
  const reviewed = await fetch(`${baseUrl}/api/exhibitions/${firstExhibitionId}/exhibitors/${exhibitor.participationId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ status: "rejected", reviewNote: `  ${note}  ` }),
  });
  assert.equal(reviewed.status, 200, await reviewed.clone().text());
  assert.equal((await reviewed.json()).participant.reviewNote, note);

  const mine = await fetch(`${baseUrl}/api/exhibitor/participations`, { headers: { Authorization: `Bearer ${exhibitor.token}` } }).then((r) => r.json());
  const list = (mine.participations ?? mine) as Array<{ id: string; status: string; reviewNote: string | null }>;
  const row = list.find((p) => p.id === exhibitor.participationId);
  assert.equal(row?.status, "rejected");
  assert.equal(row?.reviewNote, note);

  // Notifications go through the outbox; the queued intent carries the message the exhibitor gets.
  const intents = await prisma.$queryRaw<Array<{ payload: { message?: string } }>>`
    SELECT payload FROM notification_intents
    WHERE event_type = 'EXHIBITOR_APPLICATION_REJECTED' AND entity_id = ${exhibitor.participationId}
  `;
  assert.equal(intents.length, 1);
  assert.ok(intents[0].payload.message?.includes(note), `notification should carry the note: ${intents[0].payload.message}`);
});

test("approving without a note leaves the note empty", async () => {
  const ts = Date.now();
  const { organizerId, token, firstExhibitionId } = await bootstrapOrganizer(baseUrl, "review-note-approve", ts);
  organizerIds.push(organizerId);
  const exhibitor = await applyAsExhibitor(baseUrl, firstExhibitionId, "review-note-approve-exhibitor", ts);

  const reviewed = await fetch(`${baseUrl}/api/exhibitions/${firstExhibitionId}/exhibitors/${exhibitor.participationId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ status: "approved", reviewNote: "   " }),
  });
  assert.equal(reviewed.status, 200, await reviewed.clone().text());
  assert.equal((await reviewed.json()).participant.reviewNote, null);
});
