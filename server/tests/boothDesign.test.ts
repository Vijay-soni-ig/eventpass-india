import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { boothDesignSchema, eventIsOver, publicBoothDesign, reviewBoothDesignSchema } from "../src/lib/boothDesign";
import { runDispatcherTick } from "../src/lib/notificationDispatcher";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, applyAsExhibitor, approveParticipation, createStall, cleanupOrganizers } from "./helpers/entitlementFixtures";

// An exhibitor designs their stall for the 3D hall; visitors see it only once the organizer approved it.

let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const ts = Date.now();

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

const design = {
  wallColor: "#112233",
  counter: "front",
  counterColor: "#445566",
  screen: true,
  screenColor: "#000000",
  screenText: "Free demo at 3 pm",
  banner: "left",
  bannerColor: "#AABBCC",
  bannerText: "  New   robot arms ",
};

async function call(path: string, token: string | null, method = "GET", body?: unknown) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: await res.json() };
}

const notices = async (participationId: string) =>
  (await prisma.$queryRaw<Array<{ event_type: string }>>`SELECT event_type FROM notification_intents WHERE entity_id = ${participationId} AND event_type LIKE 'BOOTH_DESIGN%' ORDER BY created_at`).map((row) => row.event_type);

test("a design is read strictly, and only what the stall has becomes public", () => {
  const parsed = boothDesignSchema.parse(design);
  assert.equal(parsed.bannerText, "New robot arms");
  assert.equal(parsed.bannerColor, "#aabbcc");
  assert.equal(boothDesignSchema.safeParse({ ...design, wallColor: "red" }).success, false);
  assert.equal(boothDesignSchema.safeParse({ ...design, wallColor: "#112233;background:url(x)" }).success, false);
  assert.equal(boothDesignSchema.safeParse({ ...design, screenText: "x".repeat(41) }).success, false);
  assert.equal(boothDesignSchema.safeParse({ ...design, counter: "roof" }).success, false);
  assert.equal(boothDesignSchema.safeParse({ ...design, extra: 1 }).success, false);
  assert.equal(boothDesignSchema.parse({ ...design, screenText: "   " }).screenText, null);
  assert.equal(boothDesignSchema.parse({ ...design, screenText: "नमस्\u200Dते" }).screenText, "नमस्\u200Dते", "joiners that Indian scripts need stay");

  assert.deepEqual(publicBoothDesign({ ...design, counter: "none", screen: false, banner: "none" }), { wallColor: "#112233" });
  assert.equal(publicBoothDesign({ nonsense: true }), null);

  assert.equal(reviewBoothDesignSchema.safeParse({ decision: "changes_requested", version: 1 }).success, false, "say what should change");
  assert.equal(reviewBoothDesignSchema.safeParse({ decision: "changes_requested", version: 1, note: "  " }).success, false);
  assert.equal(reviewBoothDesignSchema.safeParse({ decision: "approved", version: 1 }).success, true);

  const now = new Date("2026-12-27T10:00:00Z");
  const ends = (day: string | null) => eventIsOver({ endDate: day ? new Date(day) : null, event: null }, now);
  assert.equal(ends("2026-12-27"), false);
  assert.equal(ends("2026-12-25"), true);
  assert.equal(ends(null), false);
});

test("sent, approved, changed, sent back and taken out: visitors only see what the organizer approved", async () => {
  const { organizerId, token, firstExhibitionId } = await bootstrapOrganizer(baseUrl, "booth-design", ts);
  organizerIds.push(organizerId);
  const other = await bootstrapOrganizer(baseUrl, "booth-design-other", ts);
  organizerIds.push(other.organizerId);

  const stall = await createStall(baseUrl, token, firstExhibitionId, 6000);
  const stallId = stall.body.stall.id as string;
  const plans = `/api/exhibitions/${firstExhibitionId}/floor-plan-layouts`;
  const plan = (await call(plans, token, "POST", { name: "Hall", canvasWidth: 1000, canvasHeight: 700 })).body.floorPlan as { id: string; version: number };
  assert.equal((await call(`${plans}/${plan.id}/objects`, token, "POST", { expectedVersion: plan.version, stallId, x: 10, y: 10, width: 100, height: 100 })).status, 201);
  assert.equal((await call(`${plans}/${plan.id}/publish`, token, "POST", { expectedVersion: plan.version + 1 })).status, 200);

  const exhibitor = await applyAsExhibitor(baseUrl, firstExhibitionId, "booth-design-exhibitor", ts);
  const stranger = await applyAsExhibitor(baseUrl, firstExhibitionId, "booth-design-stranger", ts);
  await approveParticipation(baseUrl, token, firstExhibitionId, exhibitor.participationId);
  const mine = `/api/exhibitor/participations/${exhibitor.participationId}/booth-design`;
  const list = `/api/exhibitions/${firstExhibitionId}/booth-designs`;
  const review = `${list}/${exhibitor.participationId}`;

  assert.equal((await call(mine, exhibitor.token)).body.boothDesign, null);
  assert.equal((await call(mine, exhibitor.token, "PUT", design)).status, 409, "only for a confirmed booking");

  await prisma.exhibitionExhibitor.update({ where: { id: exhibitor.participationId }, data: { status: "confirmed", confirmedAt: new Date() } });
  await prisma.stall.update({ where: { id: stallId }, data: { status: "sold", exhibitionExhibitorId: exhibitor.participationId } });
  const onMap = async () => {
    const { body } = await call(`/api/public/exhibitions/${firstExhibitionId}/floor-plans`, null);
    return body.floorPlans[0].objects[0].stall.exhibitor as { name: string; booth?: Record<string, unknown> };
  };

  // Nobody else reads, sends or decides.
  assert.equal((await call(mine, stranger.token)).status, 404);
  assert.equal((await call(mine, stranger.token, "PUT", design)).status, 404);
  assert.equal((await call(mine, stranger.token, "DELETE")).status, 404);
  assert.equal((await call(list, other.token)).status, 404);
  assert.equal((await call(list, null)).status, 401);

  const sent = await call(mine, exhibitor.token, "PUT", design);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(sent.body.boothDesign.status, "pending");
  assert.equal(sent.body.boothDesign.inHall, false);
  assert.equal("booth" in (await onMap()), false, "not public before approval");
  assert.equal((await call(review, other.token, "PATCH", { decision: "approved", version: 1 })).status, 404);

  // Changed while it waits: one notice, and the organizer cannot approve the version they did not see.
  assert.equal((await call(mine, exhibitor.token, "PUT", { ...design, wallColor: "#223344" })).body.boothDesign.version, 2);
  assert.deepEqual(await notices(exhibitor.participationId), ["BOOTH_DESIGN_SUBMITTED"]);
  assert.equal((await call(review, token, "PATCH", { decision: "approved", version: 1 })).status, 409);

  const waiting = (await call(list, token)).body.boothDesigns;
  assert.equal(waiting.length, 1);
  assert.equal(waiting[0].version, 2);
  assert.equal(waiting[0].stalls[0].id, stallId);
  assert.equal((await call(review, token, "PATCH", { decision: "approved", version: 2 })).body.boothDesign.inHall, true);
  assert.equal((await call(review, token, "PATCH", { decision: "approved", version: 2 })).status, 409);
  assert.deepEqual((await onMap()).booth, {
    wallColor: "#223344",
    counter: { at: "front", color: "#445566" },
    screen: { color: "#000000", text: "Free demo at 3 pm" },
    banner: { at: "left", color: "#aabbcc", text: "New robot arms" },
  });

  // A changed design waits while the approved one stays; sent back, the approved one still stays.
  await call(mine, exhibitor.token, "PUT", { ...design, wallColor: "#ffffff" });
  assert.equal((await onMap()).booth?.wallColor, "#223344");
  assert.equal((await call(review, token, "PATCH", { decision: "changes_requested", version: 3 })).status, 400);
  const back = await call(review, token, "PATCH", { decision: "changes_requested", version: 3, note: "Please use a darker wall." });
  assert.equal(back.body.boothDesign.inHall, true);
  assert.equal((await call(mine, exhibitor.token)).body.boothDesign.reviewNote, "Please use a darker wall.");
  assert.equal((await onMap()).booth?.wallColor, "#223344");

  // A colleague who still has the same version open changes nothing: it is no longer waiting.
  assert.equal((await call(review, token, "PATCH", { decision: "changes_requested", version: 3, note: "Too dark" })).status, 409);
  assert.equal((await call(review, token, "PATCH", { decision: "approved", version: 3 })).status, 409);
  assert.equal((await onMap()).booth?.wallColor, "#223344");

  // Taking it out of the hall is a decision of its own; a second time there is nothing left to take out.
  assert.equal((await call(review, token, "PATCH", { decision: "taken_out", version: 3 })).status, 400);
  const out = await call(review, token, "PATCH", { decision: "taken_out", version: 3, note: "Remove the offer." });
  assert.equal(out.body.boothDesign.inHall, false);
  assert.equal("booth" in (await onMap()), false);
  assert.equal((await call(review, token, "PATCH", { decision: "taken_out", version: 3, note: "Again" })).status, 409);
  assert.deepEqual(await notices(exhibitor.participationId), [
    "BOOTH_DESIGN_SUBMITTED", "BOOTH_DESIGN_APPROVED", "BOOTH_DESIGN_SUBMITTED", "BOOTH_DESIGN_CHANGES_REQUESTED", "BOOTH_DESIGN_CHANGES_REQUESTED",
  ]);

  // A suspended business's design is not shown, and removing one needs no approval.
  await call(mine, exhibitor.token, "PUT", design);
  assert.equal((await call(review, token, "PATCH", { decision: "taken_out", version: 4, note: "Not yet" })).status, 409, "one that waits is approved or sent back");
  assert.equal((await call(review, token, "PATCH", { decision: "approved", version: 4 })).status, 200);
  const { exhibitorBusinessId } = await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: exhibitor.participationId } });
  await prisma.exhibitorBusiness.update({ where: { id: exhibitorBusinessId }, data: { suspended: true } });
  assert.equal("booth" in (await onMap()), false);
  await prisma.exhibitorBusiness.update({ where: { id: exhibitorBusinessId }, data: { suspended: false } });
  assert.ok((await onMap()).booth);
  assert.equal((await call(mine, exhibitor.token, "DELETE")).status, 200);
  assert.equal("booth" in (await onMap()), false);
  assert.equal((await call(list, token)).body.boothDesigns.length, 0);
  assert.equal((await call(mine, exhibitor.token)).body.boothDesign, null);
  assert.equal((await call(review, token, "PATCH", { decision: "approved", version: 4 })).status, 404);

  // Removed while it waits and another one sent: a new version and a new notice, so the unseen one is never approved.
  assert.equal((await call(mine, exhibitor.token, "PUT", design)).body.boothDesign.version, 5);
  await call(mine, exhibitor.token, "DELETE");
  assert.equal((await call(mine, exhibitor.token, "PUT", { ...design, bannerText: "Something else" })).body.boothDesign.version, 6);
  assert.equal((await call(review, token, "PATCH", { decision: "approved", version: 5 })).status, 409);
  assert.deepEqual((await notices(exhibitor.participationId)).slice(-2), ["BOOTH_DESIGN_SUBMITTED", "BOOTH_DESIGN_SUBMITTED"]);

  // A finished event's hall does not change any more, on either side.
  await prisma.exhibition.update({ where: { id: firstExhibitionId }, data: { startDate: new Date("2026-01-01"), endDate: new Date("2026-01-02") } });
  await prisma.event.updateMany({ where: { exhibition: { id: firstExhibitionId } }, data: { startDate: new Date("2026-01-01"), endDate: new Date("2026-01-02") } });
  assert.equal((await call(review, token, "PATCH", { decision: "approved", version: 6 })).status, 409);
  assert.equal((await call(mine, exhibitor.token, "PUT", design)).status, 409);

  // The notices really arrive in both sides' lists.
  for (let i = 0; i < 20; i++) {
    const done = await runDispatcherTick("booth-design-test", 50);
    if (done.intentsProcessed + done.deliveriesProcessed === 0) break;
  }
  const arrived = await prisma.notification.findMany({ where: { entityId: exhibitor.participationId, type: { in: ["BOOTH_DESIGN_SUBMITTED", "BOOTH_DESIGN_APPROVED", "BOOTH_DESIGN_CHANGES_REQUESTED"] } }, select: { type: true, userId: true } });
  const organizerUsers = (await prisma.organizerMembership.findMany({ where: { organizerId }, select: { userId: true } })).map((row) => row.userId);
  const seen = new Set(arrived.map((row) => `${row.type} ${organizerUsers.includes(row.userId) ? "organizer" : "exhibitor"}`));
  assert.deepEqual([...seen].sort(), ["BOOTH_DESIGN_APPROVED exhibitor", "BOOTH_DESIGN_CHANGES_REQUESTED exhibitor", "BOOTH_DESIGN_SUBMITTED organizer"]);
});
