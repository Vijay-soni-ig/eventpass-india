import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { applyAsExhibitor, bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { signupUser } from "./helpers/phase21bFixtures";
import { createExhibitionTicketOrder } from "./helpers/exhibitionTicketOrder";
import { addStamp } from "../src/lib/expoPass";

/** Expo Pass: one stamp per visitor per stall, an offer once per visitor, and nothing for people who didn't come. */

let baseUrl: string;
let stop: () => Promise<void>;
let switchBefore: boolean | null = null;
const organizerIds: string[] = [];
const visitorIds: string[] = [];
const ts = Date.now();
const DAY = 86_400_000;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  switchBefore = (await prisma.platformSettings.findUnique({ where: { id: "singleton" } }))?.expoPassEnabled ?? null;
  await prisma.platformSettings.upsert({ where: { id: "singleton" }, create: { id: "singleton", expoPassEnabled: true }, update: { expoPassEnabled: true } });
});

after(async () => {
  if (switchBefore === null) await prisma.platformSettings.delete({ where: { id: "singleton" } });
  else await prisma.platformSettings.update({ where: { id: "singleton" }, data: { expoPassEnabled: switchBefore } });
  await cleanupOrganizers(organizerIds);
  await prisma.user.deleteMany({ where: { id: { in: visitorIds } } });
  await stop();
  await prisma.$disconnect();
});

async function call(token: string | null, method: string, path: string, body?: unknown) {
  const res = await fetch(`${baseUrl}/api${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function setUp(label: string, { exhibitors = 3, stampsNeeded = 2 } = {}) {
  const organizer = await bootstrapOrganizer(baseUrl, `pass-${label}`, ts);
  organizerIds.push(organizer.organizerId);
  const exhibitionId = organizer.firstExhibitionId;
  const dates = { startDate: new Date(Date.now() - DAY), endDate: new Date(Date.now() + DAY) };
  const { eventId } = await prisma.exhibition.update({ where: { id: exhibitionId }, data: dates });
  await prisma.event.update({ where: { id: eventId! }, data: dates });
  await prisma.eventModuleEnablement.upsert({ where: { eventId_moduleType: { eventId: eventId!, moduleType: "LEADS" } }, create: { eventId: eventId!, moduleType: "LEADS", enabled: true }, update: { enabled: true } });
  const stalls = [];
  for (let i = 0; i < exhibitors; i += 1) {
    const person = await applyAsExhibitor(baseUrl, exhibitionId, `pass-${label}-${i}`, ts);
    const row = await prisma.exhibitionExhibitor.update({ where: { id: person.participationId }, data: { status: "confirmed" } });
    stalls.push({ ...person, businessId: row.exhibitorBusinessId });
  }
  const on = await call(organizer.token, "PUT", `/organizer/expo-pass/${eventId}`, { enabled: true, stampsNeeded });
  assert.equal(on.status, 200, JSON.stringify(on.body));
  const { id: ticketTypeId } = await prisma.ticketType.findFirstOrThrow({ where: { exhibitionId } });
  return { organizer, exhibitionId, eventId: eventId!, stalls, ticketTypeId };
}
type Setup = Awaited<ReturnType<typeof setUp>>;

const signup = async (label: string) => {
  const email = `pass-visitor-${label}-${ts}@example.com`;
  const person = await signupUser(baseUrl, email, `Visitor ${label}`, "visitor");
  visitorIds.push(person.userId);
  return { ...person, email };
};
async function buyTicket(setup: Setup, person: { userId: string; email: string }) {
  const { tickets } = await createExhibitionTicketOrder({ buyerUserId: person.userId, exhibitionId: setup.exhibitionId, ticketTypeId: setup.ticketTypeId, attendeeName: "A Visitor", attendeeEmail: person.email });
  return tickets[0].id;
}
async function enter(setup: Setup, ticketId: string) {
  await prisma.eventTicket.update({ where: { id: ticketId }, data: { status: "USED", checkedInAt: new Date() } });
  await prisma.eventTicketCheckIn.create({ data: { eventTicketId: ticketId, eventId: setup.eventId, scannedByUserId: setup.organizer.userId } });
}
async function visitor(setup: Setup, label: string) {
  const person = await signup(label);
  const ticketId = await buyTicket(setup, person);
  await enter(setup, ticketId);
  return { ...person, ticketId };
}
type Stall = Setup["stalls"][number];
const signToken = async (setup: Setup, stall: Stall) => {
  const res = await call(stall.token, "GET", `/exhibitor/expo-pass/place?eventId=${setup.eventId}&exhibitorBusinessId=${stall.businessId}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return (res.body.sign.link as string).split("/stamp/")[1];
};
/** Lets the minute between two scans pass. */
const aMinuteLater = (userId: string) => prisma.expoPassStamp.updateMany({ where: { holder: { userId } }, data: { createdAt: new Date(Date.now() - 2 * 60_000) } });
const stampAll = async (setup: Setup, userId: string, count: number) => {
  for (const stall of setup.stalls.slice(0, count)) assert.equal((await addStamp({ eventId: setup.eventId, exhibitorBusinessId: stall.businessId, userId, method: "STALL_SCAN" })).kind, "stamped");
};
const offer = (setup: Setup, stall: Stall, extra: object = {}) => call(stall.token, "POST", "/exhibitor/expo-pass/offers", { eventId: setup.eventId, exhibitorBusinessId: stall.businessId, title: "Free tote bag", ...extra });
const redeem = (setup: Setup, stall: Stall, offerId: string, ticketId: string, token = stall.token) => call(token, "POST", "/exhibitor/expo-pass/redeem", { eventId: setup.eventId, exhibitorBusinessId: stall.businessId, offerId, ticketId });

test("one stamp per visitor per stall, a minute apart, also when scanned many times at once", async () => {
  const setup = await setUp("stamps");
  const person = await visitor(setup, "stamps");
  const [first, second] = [await signToken(setup, setup.stalls[0]), await signToken(setup, setup.stalls[1])];
  assert.equal(await signToken(setup, setup.stalls[0]), first, "the printed sign keeps working");

  const burst = await Promise.all(Array.from({ length: 6 }, () => call(person.token, "POST", "/expo-pass/stamp", { token: first })));
  assert.ok(burst.every((res) => res.status === 200), JSON.stringify(burst));
  assert.equal(burst.filter((res) => res.body.stamped).length, 1);

  const tooSoon = await call(person.token, "POST", "/expo-pass/stamp", { token: second });
  assert.equal(tooSoon.status, 429);
  assert.equal(tooSoon.body.code, "WAIT");
  assert.ok(tooSoon.body.seconds > 0 && tooSoon.body.seconds <= 60);
  await aMinuteLater(person.userId);
  assert.equal((await call(person.token, "POST", "/expo-pass/stamp", { token: second })).body.stamped, true);
  assert.equal((await call(person.token, "POST", "/expo-pass/stamp", { token: second })).body.stamped, false);

  const pass = await call(person.token, "GET", `/expo-pass/${setup.eventId}`);
  assert.equal(pass.status, 200);
  assert.deepEqual(pass.body.progress, { stalls: 2, invites: 0, total: 2, needed: 2, unlocked: true });
  assert.equal(pass.body.stamps.length, 2);

  // A new sign: the old photo stops working, the stamps stay.
  const replaced = await call(setup.stalls[0].token, "POST", "/exhibitor/expo-pass/new-sign", { eventId: setup.eventId, exhibitorBusinessId: setup.stalls[0].businessId });
  assert.equal(replaced.status, 200);
  assert.equal((await call(person.token, "POST", "/expo-pass/stamp", { token: first })).body.code, "OFF");
  assert.equal(await prisma.expoPassStamp.count({ where: { eventId: setup.eventId } }), 2);

  const seen = await call(setup.organizer.token, "GET", `/organizer/expo-pass/${setup.eventId}`);
  assert.deepEqual([seen.body.visitors, seen.body.stamps, seen.body.exhibitors], [1, 2, 3]);
});

test("no stamp without coming in, on another day, at your own stall, or with a made-up code", async () => {
  const setup = await setUp("refused");
  const token = await signToken(setup, setup.stalls[0]);
  const outside = await signup("outside");
  const code = async (who: { token: string }, sign = token) => { const res = await call(who.token, "POST", "/expo-pass/stamp", { token: sign }); return res.body.code; };
  assert.equal(await code(outside), "NOT_ENTERED", "no ticket");
  const ticketId = await buyTicket(setup, outside);
  assert.equal(await code(outside), "NOT_ENTERED", "a ticket nobody scanned");
  await enter(setup, ticketId);
  await prisma.event.update({ where: { id: setup.eventId }, data: { startDate: new Date(Date.now() + 5 * DAY), endDate: new Date(Date.now() + 6 * DAY) } });
  assert.equal(await code(outside), "NOT_TODAY", "before the event");
  await prisma.event.update({ where: { id: setup.eventId }, data: { startDate: new Date(Date.now() - 6 * DAY), endDate: new Date(Date.now() - 5 * DAY) } });
  assert.equal(await code(outside), "NOT_TODAY", "after the event");
  await prisma.event.update({ where: { id: setup.eventId }, data: { startDate: new Date(Date.now() - DAY), endDate: new Date(Date.now() + DAY) } });

  assert.equal(await code(outside, "A".repeat(22)), "OFF");
  assert.equal(await code(outside, "../etc"), "OFF");
  assert.equal((await call(null, "POST", "/expo-pass/stamp", { token })).status, 401);

  const owner = setup.stalls[0];
  await enter(setup, await buyTicket(setup, { userId: owner.userId, email: `own-${ts}@example.com` }));
  assert.equal(await code(owner), "OWN_STALL");

  // The ticket is refunded: what it opened closes again.
  await prisma.eventTicket.update({ where: { id: ticketId }, data: { status: "REFUNDED" } });
  assert.equal(await code(outside), "NOT_ENTERED");
  await prisma.eventTicket.update({ where: { id: ticketId }, data: { status: "USED" } });

  await prisma.exhibitionExhibitor.update({ where: { id: owner.participationId }, data: { status: "cancelled" } });
  assert.equal(await code(outside), "OFF", "an exhibitor who left");
  await prisma.exhibitionExhibitor.update({ where: { id: owner.participationId }, data: { status: "confirmed" } });

  // Each switch closes it: the event, leads, and the platform.
  await call(setup.organizer.token, "PUT", `/organizer/expo-pass/${setup.eventId}`, { enabled: false, stampsNeeded: 2 });
  assert.equal(await code(outside), "OFF");
  await call(setup.organizer.token, "PUT", `/organizer/expo-pass/${setup.eventId}`, { enabled: true, stampsNeeded: 2 });
  const leads = { where: { eventId_moduleType: { eventId: setup.eventId, moduleType: "LEADS" as const } } };
  await prisma.eventModuleEnablement.update({ ...leads, data: { enabled: false } });
  assert.equal(await code(outside), "OFF");
  assert.equal((await call(setup.organizer.token, "PUT", `/organizer/expo-pass/${setup.eventId}`, { enabled: true, stampsNeeded: 2 })).status, 409);
  await prisma.eventModuleEnablement.update({ ...leads, data: { enabled: true } });
  await prisma.platformSettings.update({ where: { id: "singleton" }, data: { expoPassEnabled: false } });
  try {
    assert.equal(await code(outside), "OFF");
    assert.equal((await call(setup.organizer.token, "PUT", `/organizer/expo-pass/${setup.eventId}`, { enabled: true, stampsNeeded: 2 })).status, 409);
    assert.equal((await call(null, "GET", `/public/events/${setup.eventId}`)).body.event.expoPass, null);
  } finally {
    await prisma.platformSettings.update({ where: { id: "singleton" }, data: { expoPassEnabled: true } });
  }
});

test("an offer is used once per visitor, and the last one goes to one visitor only", async () => {
  const setup = await setUp("offers", { exhibitors: 2 });
  const [stall, other] = setup.stalls;
  const [one, two] = [await visitor(setup, "offer-1"), await visitor(setup, "offer-2")];
  const made = await offer(setup, stall, { quantity: 1, details: "At our stall" });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const offerId = made.body.id as string;

  await stampAll(setup, one.userId, 1);
  assert.equal((await redeem(setup, stall, offerId, one.ticketId)).status, 409, "not enough stamps yet");
  for (const person of [one, two]) for (const at of setup.stalls) await addStamp({ eventId: setup.eventId, exhibitorBusinessId: at.businessId, userId: person.userId, method: "STALL_SCAN" });

  const race = await Promise.all([one, two, one, two].map((person) => redeem(setup, stall, offerId, person.ticketId)));
  assert.equal(race.filter((res) => res.status === 200).length, 1, JSON.stringify(race.map((res) => res.body)));
  assert.equal(await prisma.expoPassRedemption.count({ where: { offerId } }), 1);

  const open = (await offer(setup, stall, { title: "10% off today" })).body.id as string;
  const twice = await Promise.all(Array.from({ length: 4 }, () => redeem(setup, stall, open, one.ticketId)));
  assert.equal(twice.filter((res) => res.status === 200).length, 1);
  assert.ok(twice.some((res) => /already used/.test(res.body.error ?? "")));

  // Somebody else's offer, stall or ticket.
  assert.equal((await redeem(setup, other, open, two.ticketId)).status, 404, "another company's offer");
  assert.equal((await redeem(setup, stall, open, two.ticketId, other.token)).status, 404, "another company's stall");
  assert.equal((await redeem(setup, stall, open, open)).status, 404, "not a ticket");
  assert.equal((await call(other.token, "POST", `/exhibitor/expo-pass/offers/${open}/stop`)).status, 404);
  assert.equal((await call(two.token, "GET", `/exhibitor/expo-pass/place?eventId=${setup.eventId}&exhibitorBusinessId=${stall.businessId}`)).status, 403);

  // Stopped: gone for new visitors, still on the pass of the one who used it.
  assert.equal((await call(stall.token, "POST", `/exhibitor/expo-pass/offers/${open}/stop`)).status, 200);
  assert.equal((await redeem(setup, stall, open, two.ticketId)).status, 409);
  const titles = async (token: string) => (await call(token, "GET", `/expo-pass/${setup.eventId}`)).body.offers.map((row: { title: string; used: boolean }) => `${row.title}:${row.used}`);
  assert.ok((await titles(one.token)).includes("10% off today:true"));
  assert.ok(!(await titles(two.token)).some((row: string) => row.startsWith("10%")));

  const list = await call(stall.token, "GET", `/exhibitor/expo-pass/place?eventId=${setup.eventId}&exhibitorBusinessId=${stall.businessId}`);
  assert.deepEqual(list.body.offers.map((row: { used: number; left: number | null; stopped: boolean }) => [row.used, row.left, row.stopped]), [[1, null, true], [1, 0, false]]);
  assert.ok(!JSON.stringify(list.body).includes("@"), "exhibitors get counts, never who");
});

test("a company has at most three offers at a time, and only its managers add them", async () => {
  const setup = await setUp("limit", { exhibitors: 1 });
  const [stall] = setup.stalls;
  assert.equal((await offer(setup, stall, { title: "x" })).status, 400);
  assert.equal((await offer(setup, stall, { quantity: 0 })).status, 400);
  const many = await Promise.all(Array.from({ length: 6 }, (_, i) => offer(setup, stall, { title: `Offer number ${i}` })));
  assert.equal(many.filter((res) => res.status === 201).length, 3);
  const staff = await signupUser(baseUrl, `pass-staff-${ts}@example.com`, "Staff", "visitor");
  visitorIds.push(staff.userId);
  await prisma.exhibitorMembership.create({ data: { userId: staff.userId, exhibitorBusinessId: stall.businessId, role: "staff", status: "active" } });
  assert.equal((await call(staff.token, "POST", "/exhibitor/expo-pass/offers", { eventId: setup.eventId, exhibitorBusinessId: stall.businessId, title: "Staff offer" })).status, 404);
  assert.equal((await call(staff.token, "GET", "/exhibitor/expo-pass")).body.places[0].canManage, false);

  // The organizer can take one down, but not another organizer.
  const stranger = await bootstrapOrganizer(baseUrl, "pass-stranger", ts);
  organizerIds.push(stranger.organizerId);
  const id = many.find((res) => res.status === 201)!.body.id;
  assert.equal((await call(stranger.token, "POST", `/organizer/expo-pass/${setup.eventId}/offers/${id}/stop`)).status, 404);
  assert.equal((await call(stranger.token, "GET", `/organizer/expo-pass/${setup.eventId}`)).status, 404);
  assert.equal((await call(stranger.token, "PUT", `/organizer/expo-pass/${setup.eventId}`, { enabled: false, stampsNeeded: 2 })).status, 404);
  assert.equal((await call(setup.organizer.token, "POST", `/organizer/expo-pass/${setup.eventId}/offers/${id}/stop`)).status, 200);
  assert.equal((await call(null, "GET", `/public/events/${setup.eventId}`)).body.event.expoPass.offers.length, 2);
});

test("scanning a ticket at the stall saves the lead, gives the stamp and shows the offers", async () => {
  const setup = await setUp("scan", { exhibitors: 2 });
  const [stall, other] = setup.stalls;
  const person = await visitor(setup, "scan");
  const offerId = (await offer(setup, stall)).body.id;
  await addStamp({ eventId: setup.eventId, exhibitorBusinessId: other.businessId, userId: person.userId, method: "STALL_SCAN" });
  const scan = () => call(stall.token, "POST", "/event-leads/from-ticket", { eventId: setup.eventId, ticketId: person.ticketId, exhibitorBusinessId: stall.businessId, exhibitionExhibitorId: stall.participationId });
  const first = await scan();
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.deepEqual({ ...first.body.expoPass, offers: first.body.expoPass.offers.map((row: { id: string; used: boolean }) => [row.id, row.used]) }, { stamps: 2, needed: 2, unlocked: true, offers: [[offerId, false]] });
  const given = await redeem(setup, stall, offerId, person.ticketId);
  assert.equal(given.body.expoPass.offers[0].used, true);
  const again = await scan();
  assert.equal(again.body.duplicate, true);
  assert.equal(again.body.expoPass.offers[0].used, true);

  await call(setup.organizer.token, "PUT", `/organizer/expo-pass/${setup.eventId}`, { enabled: false, stampsNeeded: 2 });
  assert.equal((await scan()).body.expoPass, null, "scanning leads works without a pass");
});

test("inviting friends counts only for new people who really came, and never replaces the stalls", async () => {
  const setup = await setUp("invite", { stampsNeeded: 5 });
  const host = await visitor(setup, "host");
  const code = async (token: string) => (await call(token, "GET", `/expo-pass/${setup.eventId}`)).body.inviteCode as string;
  const progress = async (token: string) => (await call(token, "GET", `/expo-pass/${setup.eventId}`)).body.progress;
  const hostCode = await code(host.token);
  const claim = async (who: { token: string }, invite: string) => (await call(who.token, "POST", `/expo-pass/${setup.eventId}/invite`, { code: invite })).body.counted;
  assert.equal(await claim(host, hostCode), false, "yourself");
  const already = await signup("already");
  await buyTicket(setup, already);
  assert.equal(await claim(already, hostCode), false, "somebody who was coming anyway");

  const friends = [];
  for (let i = 0; i < 4; i += 1) {
    const friend = await signup(`friend-${i}`);
    assert.equal(await claim(friend, hostCode), true);
    assert.equal(await claim(friend, hostCode), false, "only once");
    friends.push({ ...friend, ticketId: await buyTicket(setup, friend) });
  }
  assert.equal((await progress(host.token)).invites, 0, "nobody came yet");
  await enter(setup, friends[0].ticketId);
  assert.equal((await progress(host.token)).invites, 1);
  assert.equal((await progress(friends[0].token)).invites, 1, "the friend gets one too");
  for (const friend of friends.slice(1)) await enter(setup, friend.ticketId);
  assert.equal((await progress(host.token)).invites, 3, "three at most");

  // An easy pass still needs at least one stall.
  assert.equal((await call(setup.organizer.token, "PUT", `/organizer/expo-pass/${setup.eventId}`, { enabled: true, stampsNeeded: 2 })).status, 200);
  assert.deepEqual(await progress(host.token), { stalls: 0, invites: 1, total: 1, needed: 2, unlocked: false });
});

test("the organizer can make the pass easier once people collect, not harder", async () => {
  const setup = await setUp("harder", { stampsNeeded: 3 });
  const save = (stampsNeeded: number) => call(setup.organizer.token, "PUT", `/organizer/expo-pass/${setup.eventId}`, { enabled: true, stampsNeeded });
  assert.equal((await save(5)).status, 200);
  assert.equal((await save(1)).status, 400);
  const person = await visitor(setup, "harder");
  await stampAll(setup, person.userId, 1);
  assert.equal((await save(6)).status, 409);
  assert.equal((await save(4)).status, 200);
  assert.equal((await call((await signup("no-ticket")).token, "GET", `/expo-pass/${setup.eventId}`)).status, 404, "a pass needs a ticket");
});
