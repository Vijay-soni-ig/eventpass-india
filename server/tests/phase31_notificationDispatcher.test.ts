import { test, before, beforeEach, after } from "node:test";
import { stallInvoicePdfForEmail } from "../src/lib/stallInvoiceData";
import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, applyAsExhibitor, approveParticipation, createStall, createExhibition, setSubscription, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { selectStall, initiatePayment, mockComplete } from "./helpers/phase21bFixtures";
import { enqueueNotificationIntent } from "../src/lib/notificationOutboxService";
import { processOneIntent, processOneDelivery, runDispatcherTick } from "../src/lib/notificationDispatcher";
import { releaseExpiredReservations, RESERVATION_EXPIRY_MS } from "../src/lib/stallReservationExpiry";

/** Backdates a stall's reservedAt past the expiry window — same trick server/tests/phase30_reservationExpiry.test.ts uses to simulate an abandoned reservation without waiting a real hour. */
async function backdateReservation(stallId: string) {
  await prisma.stall.update({
    where: { id: stallId },
    data: { reservedAt: new Date(Date.now() - RESERVATION_EXPIRY_MS - 60_000) },
  });
}

let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const reusableParticipationFixtures: Array<{
  organizerId: string;
  organizerUserId: string;
  organizerToken: string;
  firstExhibitionId: string;
  ownerUserId: string;
  exhibitorToken: string;
  participationId: string;
}> = [];
const ts = Date.now();

before(async () => {
  // CI must not call an external email provider. The provider is explicitly
  // switched to a deterministic test adapter; production still requires Resend.
  process.env.NOTIFICATION_EMAIL_PROVIDER = "mock";
  ({ baseUrl, stop } = await startTestServer());
});

// The outbox is a genuinely global FIFO queue by design
// (claimNotificationIntent/claimNotificationDelivery pick the OLDEST
// eligible row, not a row scoped to any particular test) — exactly the
// real-world behavior a dispatcher needs. That means each test needs to
// start from an empty queue: a row left behind by an earlier test in this
// same file (e.g. one that only asserts on delivery status without draining
// them) would otherwise get claimed by a later, unrelated test's concurrent-
// claim assertions instead of its own rows. These two tables are wholly
// owned by this phase — safe to clear before every test.
beforeEach(async () => {
  await prisma.$executeRaw`DELETE FROM notification_deliveries`;
  await prisma.$executeRaw`DELETE FROM notification_intents`;
});

after(async () => {
  await cleanupOrganizers(organizerIds);
  await stop();
  delete process.env.NOTIFICATION_EMAIL_PROVIDER;
  await prisma.$disconnect();
});

async function getIntentStatus(intentId: string): Promise<{ status: string; attempts: number }> {
  const rows = await prisma.$queryRaw<Array<{ status: string; attempts: number }>>`
    SELECT status, attempts FROM notification_intents WHERE id = ${intentId}
  `;
  return rows[0];
}

async function getDeliveries(intentId: string): Promise<Array<{ id: string; channel: string; status: string; attempts: number; recipient_user_id: string }>> {
  return prisma.$queryRaw`SELECT id, channel, status, attempts, recipient_user_id FROM notification_deliveries WHERE intent_id = ${intentId} ORDER BY channel ASC`;
}

/** Sets up a fresh exhibitor business (owned by a known user) under a fresh organizer, for tests that need a real, resolvable STALL_RESERVATION_EXPIRED recipient without going through the full reserve/expire flow every time. */
async function setupBusinessOwner(label: string, tsOffset: number) {
  const { organizerId, userId: organizerUserId, token: organizerToken, firstExhibitionId } = await bootstrapOrganizer(baseUrl, label, ts + tsOffset);
  organizerIds.push(organizerId);
  const exhibitor = await applyAsExhibitor(baseUrl, firstExhibitionId, `${label}-x`, ts + tsOffset);
  const fixture = { organizerId, organizerUserId, organizerToken, firstExhibitionId, ownerUserId: exhibitor.userId, exhibitorToken: exhibitor.token, participationId: exhibitor.participationId };
  reusableParticipationFixtures.push(fixture);
  return fixture;
}

test("notification dispatcher: successful dispatch — intent resolves, fans out, delivers IN_APP, and completes", async () => {
  const { ownerUserId, participationId } = await setupBusinessOwner("phase31-success", 0);

  const enqueued = await enqueueNotificationIntent({
    eventKey: `test:${randomUUID()}`,
    idempotencyKey: `test:${randomUUID()}`,
    eventType: "STALL_RESERVATION_EXPIRED",
    entityType: "ExhibitionExhibitor",
    entityId: participationId,
    payload: { exhibitionId: "test-exhibition", stallId: "test-stall" },
  });

  const intentResult = await processOneIntent("test-worker-1");
  assert.equal(intentResult, "processed");
  const intentStatus = await getIntentStatus(enqueued.id);
  assert.equal(intentStatus.status, "COMPLETED");

  const deliveries = await getDeliveries(enqueued.id);
  assert.equal(deliveries.length, 2, "IN_APP and EMAIL deliveries must both be created for this resolver");
  assert.deepEqual(deliveries.map((d) => d.channel).sort(), ["EMAIL", "IN_APP"]);
  assert.ok(deliveries.every((d) => d.status === "PENDING"));

  let drained = 0;
  while ((await processOneDelivery("test-worker-1")) === "processed" && drained < 10) drained++;
  assert.equal(drained, 2);

  const finalDeliveries = await getDeliveries(enqueued.id);
  assert.ok(finalDeliveries.every((d) => d.status === "SENT"), JSON.stringify(finalDeliveries));

  const notification = await prisma.notification.findFirst({
    where: { userId: ownerUserId, type: "STALL_RESERVATION_EXPIRED", entityId: participationId, sourceVersion: enqueued.id },
  });
  assert.ok(notification, "the IN_APP delivery must have written a real row into the existing notifications table");
  assert.equal(notification!.actionUrl, "/exhibitor-dashboard/participations");
  assert.match(notification!.title, /expired/i);
});

test("notification dispatcher: temporary provider failure retries with backoff, then succeeds", async () => {
  const { ownerUserId, participationId } = await setupBusinessOwner("phase31-retry", 1);

  const enqueued = await enqueueNotificationIntent({
    eventKey: `test:${randomUUID()}`,
    idempotencyKey: `test:${randomUUID()}`,
    eventType: "STALL_RESERVATION_EXPIRED",
    entityType: "ExhibitionExhibitor",
    entityId: participationId,
    // The mock EMAIL adapter fails every attempt <= 1, succeeds from attempt 2 onward.
    payload: { exhibitionId: "test-exhibition", stallId: "test-stall", __testForceFailUntilAttempt: 1 },
  });

  await processOneIntent("test-worker-1");
  const deliveries = await getDeliveries(enqueued.id);
  const emailDelivery = deliveries.find((d) => d.channel === "EMAIL")!;
  assert.ok(emailDelivery);

  // Two deliveries (IN_APP + EMAIL) were created in the same fan-out — their
  // created_at can tie, so claimNotificationDelivery's FIFO order between them
  // is not guaranteed. Drain both unconditionally (two calls) rather than
  // assuming which one a single call happens to pick, then assert on the
  // EMAIL delivery specifically by id.
  await processOneDelivery("test-worker-1");
  await processOneDelivery("test-worker-1");

  const afterFirst = await prisma.$queryRaw<Array<{ status: string; attempts: number; available_at: Date; last_error: string | null }>>`
    SELECT status, attempts, available_at, last_error FROM notification_deliveries WHERE id = ${emailDelivery.id}
  `;
  assert.equal(afterFirst[0].status, "RETRY_WAIT");
  assert.equal(afterFirst[0].attempts, 1);
  assert.match(afterFirst[0].last_error ?? "", /Simulated transient provider failure/);
  assert.ok(afterFirst[0].available_at.getTime() > Date.now(), "retry must be scheduled in the future, not immediately claimable");

  // Move the retry into the past so it's claimable now, without waiting for the real backoff window.
  await prisma.$executeRaw`UPDATE notification_deliveries SET available_at = NOW() - INTERVAL '1 second' WHERE id = ${emailDelivery.id}`;

  const secondAttempt = await processOneDelivery("test-worker-1");
  assert.equal(secondAttempt, "processed");
  const afterSecond = await prisma.$queryRaw<Array<{ status: string; attempts: number }>>`
    SELECT status, attempts FROM notification_deliveries WHERE id = ${emailDelivery.id}
  `;
  assert.equal(afterSecond[0].status, "SENT", "attempt 2 must succeed since forceFailUntilAttempt is 1");
  assert.equal(afterSecond[0].attempts, 2);

  const notification = await prisma.notification.findFirst({ where: { userId: ownerUserId, sourceVersion: enqueued.id } });
  assert.ok(notification, "the IN_APP delivery (no forced failure) must have succeeded independently, in whichever of the two calls above claimed it");
});

test("notification dispatcher: a delivery that keeps failing is retried up to MAX_DELIVERY_ATTEMPTS, then permanently FAILED (never DEAD_LETTER, and never retried again)", async () => {
  const { participationId } = await setupBusinessOwner("phase31-max-attempts", 1.5);

  const enqueued = await enqueueNotificationIntent({
    eventKey: `test:${randomUUID()}`,
    idempotencyKey: `test:${randomUUID()}`,
    eventType: "STALL_RESERVATION_EXPIRED",
    entityType: "ExhibitionExhibitor",
    entityId: participationId,
    // Fails every attempt through 999 — i.e. always, for the life of this test.
    payload: { exhibitionId: "test-exhibition", stallId: "test-stall", __testForceFailUntilAttempt: 999 },
  });

  await processOneIntent("test-worker-max");
  const deliveries = await getDeliveries(enqueued.id);
  const emailDelivery = deliveries.find((d) => d.channel === "EMAIL")!;
  const inAppDelivery = deliveries.find((d) => d.channel === "IN_APP")!;
  assert.ok(emailDelivery);

  // claimNotificationDelivery claims the oldest eligible row without regard
  // to channel, and this intent's IN_APP + EMAIL deliveries can tie on
  // created_at — so take the IN_APP row out of contention directly (it has
  // no forced failure and would just succeed) rather than race it against
  // the EMAIL attempt-loop below via repeated processOneDelivery calls.
  await prisma.$executeRaw`UPDATE notification_deliveries SET status = 'SENT', locked_at = NULL, locked_by = NULL WHERE id = ${inAppDelivery.id}`;

  // Drive the EMAIL delivery through every retry attempt up to the max,
  // forcing each retry's available_at into the past so it's immediately
  // claimable instead of waiting out the real backoff window.
  for (let attempt = 1; attempt <= 5; attempt++) {
    await prisma.$executeRaw`UPDATE notification_deliveries SET available_at = NOW() - INTERVAL '1 second' WHERE id = ${emailDelivery.id}`;
    await processOneDelivery("test-worker-max");
    const row = await prisma.$queryRaw<Array<{ status: string; attempts: number }>>`
      SELECT status, attempts FROM notification_deliveries WHERE id = ${emailDelivery.id}
    `;
    assert.equal(row[0].attempts, attempt);
    if (attempt < 5) {
      assert.equal(row[0].status, "RETRY_WAIT", `attempt ${attempt} of 5 must still be retryable`);
    } else {
      assert.equal(row[0].status, "FAILED", "attempt 5 (MAX_DELIVERY_ATTEMPTS) must permanently fail the delivery, not dead-letter it — DEAD_LETTER is an intent-level status, not a delivery-level one");
    }
  }

  const auditCount = await prisma.auditLog.count({ where: { action: "notification.delivery_failed", entityId: emailDelivery.id } });
  assert.equal(auditCount, 1, "the terminal failure must be audited exactly once");

  // A FAILED delivery must never be claimed again, even once its available_at
  // is in the past — claimNotificationDelivery only matches PENDING/RETRY_WAIT
  // (or a stale PROCESSING lease), never FAILED.
  await prisma.$executeRaw`UPDATE notification_deliveries SET available_at = NOW() - INTERVAL '1 second' WHERE id = ${emailDelivery.id}`;
  const claimAttempt = await processOneDelivery("test-worker-max");
  assert.equal(claimAttempt, "empty", "a FAILED delivery must never be reclaimed, even with available_at in the past");
  const afterMax = await prisma.$queryRaw<Array<{ status: string; attempts: number }>>`
    SELECT status, attempts FROM notification_deliveries WHERE id = ${emailDelivery.id}
  `;
  assert.equal(afterMax[0].status, "FAILED");
  assert.equal(afterMax[0].attempts, 5, "a FAILED delivery must never be reclaimed or re-attempted");
});

test("notification dispatcher: duplicate worker execution — two concurrent claims on the same intent, exactly one processes it", async () => {
  const { participationId } = await setupBusinessOwner("phase31-dup-intent", 2);

  const enqueued = await enqueueNotificationIntent({
    eventKey: `test:${randomUUID()}`,
    idempotencyKey: `test:${randomUUID()}`,
    eventType: "STALL_RESERVATION_EXPIRED",
    entityType: "ExhibitionExhibitor",
    entityId: participationId,
    payload: {},
  });

  const [a, b] = await Promise.all([processOneIntent("worker-a"), processOneIntent("worker-b")]);
  const outcomes = [a, b].sort();
  assert.deepEqual(outcomes, ["empty", "processed"], "exactly one concurrent claim must win; the other must find nothing left to claim");

  const deliveries = await getDeliveries(enqueued.id);
  assert.equal(deliveries.length, 2, "the intent must be fanned out exactly once, not once per racing worker");

  const status = await getIntentStatus(enqueued.id);
  assert.equal(status.status, "COMPLETED");
});

test("notification dispatcher: duplicate worker execution on a delivery — two concurrent claims on the SAME delivery, exactly one wins", async () => {
  const { participationId } = await setupBusinessOwner("phase31-dup-delivery", 3);
  const enqueued = await enqueueNotificationIntent({
    eventKey: `test:${randomUUID()}`,
    idempotencyKey: `test:${randomUUID()}`,
    eventType: "STALL_RESERVATION_EXPIRED",
    entityType: "ExhibitionExhibitor",
    entityId: participationId,
    payload: {},
  });
  await processOneIntent("worker-setup");

  // The fan-out creates two deliveries (IN_APP + EMAIL). Racing two claimers
  // against a pool of TWO available rows doesn't reliably test "duplicate
  // worker execution" — if both racers' candidate selection happens to land
  // on the same row (a legitimate outcome when rows tie on created_at), one
  // correctly gets "empty" while the OTHER row sits untouched, which looks
  // identical to a bug from the outside but isn't one. Isolate the actual
  // invariant instead: delete one delivery so exactly ONE contended row
  // exists, then race two claimers against that single row — deterministic,
  // and exactly what "two workers try to claim the same unit of work" means.
  const deliveries = await getDeliveries(enqueued.id);
  const [keep, ...rest] = deliveries;
  for (const d of rest) {
    await prisma.$executeRaw`DELETE FROM notification_deliveries WHERE id = ${d.id}`;
  }

  const [a, b] = await Promise.all([processOneDelivery("worker-a"), processOneDelivery("worker-b")]);
  assert.deepEqual([a, b].sort(), ["empty", "processed"], "exactly one concurrent claim on the same delivery must win; the other must find nothing left to claim");

  const final = await prisma.$queryRaw<Array<{ attempts: number; status: string }>>`
    SELECT attempts, status FROM notification_deliveries WHERE id = ${keep.id}
  `;
  assert.equal(final[0].attempts, 1, "the contended delivery must be attempted exactly once, never twice, by the concurrent pair");
  assert.equal(final[0].status, "SENT");
});

test("notification dispatcher: restart recovery — a stale PROCESSING lease is reclaimable after the lease window", async () => {
  const { participationId } = await setupBusinessOwner("phase31-restart", 4);
  const enqueued = await enqueueNotificationIntent({
    eventKey: `test:${randomUUID()}`,
    idempotencyKey: `test:${randomUUID()}`,
    eventType: "STALL_RESERVATION_EXPIRED",
    entityType: "ExhibitionExhibitor",
    entityId: participationId,
    payload: {},
  });

  // Simulate a worker crashing mid-processing: claimed, locked, never finished.
  const crashed = await processOneIntent("worker-that-crashes");
  assert.equal(crashed, "processed");
  // processOneIntent completes synchronously in this test (no real crash), so
  // force the intent back into a stuck PROCESSING state with a stale lease to
  // simulate the crash scenario the claim SQL's 5-minute window guards against.
  await prisma.$executeRaw`
    UPDATE notification_intents
    SET status = 'PROCESSING', locked_at = NOW() - INTERVAL '10 minutes', locked_by = 'worker-that-crashed', completed_at = NULL
    WHERE id = ${enqueued.id}
  `;

  const beforeRecovery = await getIntentStatus(enqueued.id);
  assert.equal(beforeRecovery.status, "PROCESSING");

  const recovered = await processOneIntent("worker-recovery");
  assert.equal(recovered, "processed", "a stale (>5 minute) PROCESSING lease must be reclaimable, not stuck forever");
  const afterRecovery = await getIntentStatus(enqueued.id);
  assert.equal(afterRecovery.status, "COMPLETED");
});

test("notification dispatcher: invalid recipient is dead-lettered cleanly, no crash", async () => {
  const enqueued = await enqueueNotificationIntent({
    eventKey: `test:${randomUUID()}`,
    idempotencyKey: `test:${randomUUID()}`,
    eventType: "STALL_RESERVATION_EXPIRED",
    entityType: "ExhibitionExhibitor",
    entityId: "00000000-0000-0000-0000-000000000000", // does not exist
    payload: {},
  });

  const result = await processOneIntent("worker-invalid");
  assert.equal(result, "processed");
  const status = await getIntentStatus(enqueued.id);
  assert.equal(status.status, "DEAD_LETTER");

  const deliveries = await getDeliveries(enqueued.id);
  assert.equal(deliveries.length, 0, "no delivery rows should be created for an unresolvable recipient");

  const auditCount = await prisma.auditLog.count({ where: { action: "notification.intent_dead_letter", entityId: enqueued.id } });
  assert.equal(auditCount, 1);
});

test("notification dispatcher: unknown event type is dead-lettered cleanly, no crash", async () => {
  const enqueued = await enqueueNotificationIntent({
    eventKey: `test:${randomUUID()}`,
    idempotencyKey: `test:${randomUUID()}`,
    eventType: "SOME_EVENT_TYPE_WITH_NO_RESOLVER",
    entityType: "Whatever",
    entityId: "irrelevant",
    payload: {},
  });

  const result = await processOneIntent("worker-unknown-type");
  assert.equal(result, "processed");
  const status = await getIntentStatus(enqueued.id);
  assert.equal(status.status, "DEAD_LETTER");
});

test("notification dispatcher: a disabled channel preference creates a SUPPRESSED delivery, never attempted", async () => {
  const { ownerUserId, participationId } = await setupBusinessOwner("phase31-suppressed", 5);

  await prisma.$executeRaw`
    INSERT INTO notification_channel_preferences (user_id, event_type, channel, enabled)
    VALUES (${ownerUserId}, 'STALL_RESERVATION_EXPIRED', 'EMAIL', false)
  `;

  const enqueued = await enqueueNotificationIntent({
    eventKey: `test:${randomUUID()}`,
    idempotencyKey: `test:${randomUUID()}`,
    eventType: "STALL_RESERVATION_EXPIRED",
    entityType: "ExhibitionExhibitor",
    entityId: participationId,
    payload: {},
  });

  await processOneIntent("worker-pref");
  const deliveries = await getDeliveries(enqueued.id);
  const email = deliveries.find((d) => d.channel === "EMAIL")!;
  const inApp = deliveries.find((d) => d.channel === "IN_APP")!;
  assert.equal(email.status, "SUPPRESSED", "a disabled channel must still get an audited row, not be silently dropped");
  assert.equal(inApp.status, "PENDING", "the non-disabled channel must be unaffected");

  // A SUPPRESSED delivery must never actually be claimed/attempted.
  await processOneDelivery("worker-pref");
  const afterDrain = await getDeliveries(enqueued.id);
  assert.equal(afterDrain.find((d) => d.channel === "EMAIL")!.status, "SUPPRESSED");
  assert.equal(afterDrain.find((d) => d.channel === "IN_APP")!.status, "SENT");
});

test("notification dispatcher: a preference disabled AFTER the intent is queued (but before delivery) still suppresses that channel — delivery-time re-check, not just enqueue-time", async () => {
  const { ownerUserId, participationId } = await setupBusinessOwner("phase31-late-pref", 5.5);

  // No channel preference row exists yet — the intent is enqueued and fanned
  // out to deliveries first, exactly like a real recipient who has never
  // touched their preferences.
  const enqueued = await enqueueNotificationIntent({
    eventKey: `test:${randomUUID()}`,
    idempotencyKey: `test:${randomUUID()}`,
    eventType: "STALL_RESERVATION_EXPIRED",
    entityType: "ExhibitionExhibitor",
    entityId: participationId,
    payload: {},
  });
  await processOneIntent("worker-late-pref");
  const beforePrefChange = await getDeliveries(enqueued.id);
  assert.ok(beforePrefChange.every((d) => d.status === "PENDING"), "both channels start PENDING before any preference exists");

  // The recipient disables EMAIL only now, strictly after enqueue/fan-out.
  await prisma.$executeRaw`
    INSERT INTO notification_channel_preferences (user_id, event_type, channel, enabled)
    VALUES (${ownerUserId}, 'STALL_RESERVATION_EXPIRED', 'EMAIL', false)
  `;

  await processOneDelivery("worker-late-pref");
  await processOneDelivery("worker-late-pref");
  const afterDrain = await getDeliveries(enqueued.id);
  assert.equal(afterDrain.find((d) => d.channel === "EMAIL")!.status, "SUPPRESSED", "a preference change after enqueue must still be honored at delivery time");
  assert.equal(afterDrain.find((d) => d.channel === "IN_APP")!.status, "SENT", "the untouched channel must still deliver normally");
});

test("notification dispatcher: end-to-end — an expired reservation's notification is enqueued after the expiry transaction commits and is deliverable", async () => {
  const { organizerId, token: organizerToken, firstExhibitionId } = await bootstrapOrganizer(baseUrl, "phase31-e2e", ts + 6);
  organizerIds.push(organizerId);
  const stall = await createStall(baseUrl, organizerToken, firstExhibitionId, 16000);
  assert.equal(stall.status, 201);
  const stallId = stall.body.stall.id as string;

  const exhibitor = await applyAsExhibitor(baseUrl, firstExhibitionId, "phase31-e2e-x", ts + 6);
  await approveParticipation(baseUrl, organizerToken, firstExhibitionId, exhibitor.participationId);
  const select = await selectStall(baseUrl, exhibitor.token, exhibitor.participationId, stallId);
  assert.equal(select.status, 200);

  await backdateReservation(stallId);
  await releaseExpiredReservations(firstExhibitionId);

  const intentRows = await prisma.$queryRaw<Array<{ id: string; status: string }>>`
    SELECT id, status FROM notification_intents WHERE entity_id = ${exhibitor.participationId} AND event_type = 'STALL_RESERVATION_EXPIRED'
  `;
  assert.equal(intentRows.length, 1, "expiry must have enqueued exactly one intent for this participation");

  const tickResult = await runDispatcherTick("worker-e2e");
  assert.ok(tickResult.intentsProcessed >= 1);
  assert.ok(tickResult.deliveriesProcessed >= 1);

  const notification = await prisma.notification.findFirst({
    where: { userId: exhibitor.userId, type: "STALL_RESERVATION_EXPIRED", entityId: exhibitor.participationId },
  });
  assert.ok(notification, "the exhibitor who lost their reservation must have a real, queryable in-app notification about it");
});

test("notification dispatcher: WHATSAPP delivery uses the Meta provider path and fails closed when provider configuration is absent", async () => {
  const user = await prisma.user.create({
    data: {
      email: `phase31-whatsapp-${randomUUID()}@example.com`,
      passwordHash: "test-only",
      fullName: "WhatsApp Dispatcher Test",
      userType: "visitor",
    },
  });
  try {
    await prisma.whatsAppConsent.create({
      data: {
        userId: user.id,
        phoneE164: "919876543210",
        status: "OPTED_IN",
        source: "test",
        consentText: "Test consent",
        consentedAt: new Date(),
      },
    });

    const enqueued = await enqueueNotificationIntent({
      eventKey: `test:${randomUUID()}`,
      idempotencyKey: `test:${randomUUID()}`,
      eventType: "REGISTRATION_CONFIRMED",
      entityType: "EventRegistration",
      entityId: randomUUID(),
      payload: { userId: user.id, eventTitle: "WhatsApp routing test", whatsappParameters: ["WhatsApp routing test"] },
    });

    await processOneIntent("worker-whatsapp");
    const deliveries = await getDeliveries(enqueued.id);
    const whatsapp = deliveries.find((d) => d.channel === "WHATSAPP");
    assert.ok(whatsapp, "registration-confirmed must fan out a WhatsApp delivery");
    assert.equal(whatsapp!.status, "PENDING");

    const provider = await prisma.$queryRaw<Array<{ provider: string | null }>>`
      SELECT provider FROM notification_deliveries WHERE id = ${whatsapp!.id}
    `;
    assert.equal(provider[0].provider, "meta_whatsapp");

    // This intent fans out to IN_APP, EMAIL, PUSH, and WHATSAPP. The
    // delivery queue is FIFO and intentionally does not prioritize channels,
    // so isolate the WhatsApp delivery before asserting its provider outcome.
    await prisma.$executeRaw`UPDATE notification_deliveries SET status = 'SENT', locked_at = NULL, locked_by = NULL WHERE intent_id = ${enqueued.id} AND channel <> 'WHATSAPP'`;
    await processOneDelivery("worker-whatsapp");
    const after = await prisma.$queryRaw<Array<{ status: string; last_error: string | null }>>`
      SELECT status, last_error FROM notification_deliveries WHERE id = ${whatsapp!.id}
    `;
    assert.equal(after[0].status, "RETRY_WAIT");
    assert.match(after[0].last_error ?? "", /WhatsApp provider\/template is not configured/);
  } finally {
    await prisma.user.delete({ where: { id: user.id } });
  }
});


async function dispatchLifecycleIntent(intentId: string, workerId: string) {
  // A payment also queues the organizer team's own alert in the same transaction, so this one may be second in line.
  for (let i = 0; i < 2 && (await getIntentStatus(intentId)).status !== "COMPLETED"; i += 1) await processOneIntent(workerId);
  const intentStatus = await getIntentStatus(intentId);
  assert.equal(intentStatus.status, "COMPLETED", "lifecycle intent must be expanded");
  const initialDeliveries = await getDeliveries(intentId);
  assert.ok(initialDeliveries.length > 0, "lifecycle intent must resolve recipients");
  for (let i = 0; i < 20 && (await processOneDelivery(workerId)) === "processed"; i += 1) { /* drain */ }
  // Applications also go out by email, which has no provider in this test.
  const finalDeliveries = (await getDeliveries(intentId)).filter((delivery) => delivery.channel === "IN_APP");
  assert.ok(finalDeliveries.every((delivery) => delivery.status === "SENT"), "in-app lifecycle deliveries must be sent");
  return finalDeliveries;
}

async function createApplicationForExistingFixture(fixture: typeof reusableParticipationFixtures[number], exhibitionName: string) {
  const exhibition = await createExhibition(baseUrl, fixture.organizerToken, exhibitionName);
  assert.equal(exhibition.status, 201, JSON.stringify(exhibition.body));
  const response = await fetch(`${baseUrl}/api/exhibitor/participations`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixture.exhibitorToken}` },
    body: JSON.stringify({ exhibitionId: exhibition.body.exhibition.id }),
  });
  const body = await response.json();
  assert.equal(response.status, 201, JSON.stringify(body));
  return { exhibitionId: exhibition.body.exhibition.id as string, participationId: body.participation.id as string };
}

test("EXH-05A: application submission and review notify only authorized organizer/exhibitor members", async () => {
  const fixture = reusableParticipationFixtures[0];
  const secondFixture = reusableParticipationFixtures[1];
  assert.ok(fixture && secondFixture, "existing dispatcher fixtures should provide reusable users without additional signups");
  await setSubscription(fixture.organizerId, "growth-annual", "active");

  await prisma.organizerMembership.create({
    data: { organizerId: fixture.organizerId, userId: secondFixture.ownerUserId, role: "operations", status: "active" },
  });

  const application = await createApplicationForExistingFixture(fixture, "EXH-05A Application Event");
  const submittedRows = await prisma.$queryRaw<Array<{ id: string; event_type: string }>>`
    SELECT id, event_type FROM notification_intents
    WHERE idempotency_key = ${`exhibitor-application:${application.participationId}:submitted:v1`}
  `;
  assert.equal(submittedRows.length, 1);
  assert.equal(submittedRows[0].event_type, "EXHIBITOR_APPLICATION_SUBMITTED");
  const submittedDeliveries = await dispatchLifecycleIntent(submittedRows[0].id, "exh05a-application-worker");
  assert.deepEqual(
    submittedDeliveries.map((row) => row.recipient_user_id).sort(),
    [fixture.organizerUserId, secondFixture.ownerUserId].sort(),
    "organizer owner and operations role both have application-manage permission",
  );
  assert.ok(await prisma.notification.findFirst({ where: { userId: fixture.organizerUserId, type: "EXHIBITOR_APPLICATION_SUBMITTED", entityId: application.participationId, sourceVersion: submittedRows[0].id } }));
  assert.ok(await prisma.notification.findFirst({ where: { userId: secondFixture.ownerUserId, type: "EXHIBITOR_APPLICATION_SUBMITTED", entityId: application.participationId, sourceVersion: submittedRows[0].id } }));

  const approval = await approveParticipation(baseUrl, fixture.organizerToken, application.exhibitionId, application.participationId);
  assert.equal(approval.status, 200, JSON.stringify(approval.body));
  const approvedRows = await prisma.$queryRaw<Array<{ id: string; event_type: string }>>`
    SELECT id, event_type FROM notification_intents
    WHERE idempotency_key = ${`exhibitor-application:${application.participationId}:reviewed:approved:v1`}
  `;
  assert.equal(approvedRows.length, 1);
  assert.equal(approvedRows[0].event_type, "EXHIBITOR_APPLICATION_APPROVED");
  const approvedDeliveries = await dispatchLifecycleIntent(approvedRows[0].id, "exh05a-approval-worker");
  assert.deepEqual(approvedDeliveries.map((row) => row.recipient_user_id), [fixture.ownerUserId]);
  assert.ok(await prisma.notification.findFirst({ where: { userId: fixture.ownerUserId, type: "EXHIBITOR_APPLICATION_APPROVED", entityId: application.participationId, sourceVersion: approvedRows[0].id } }));

  const duplicateReview = await approveParticipation(baseUrl, fixture.organizerToken, application.exhibitionId, application.participationId);
  assert.notEqual(duplicateReview.status, 200, "a repeated review is not a new state transition");

  const rejectedApplication = await createApplicationForExistingFixture(fixture, "EXH-05A Rejection Event");
  const rejectedSubmissionRows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM notification_intents
    WHERE idempotency_key = ${`exhibitor-application:${rejectedApplication.participationId}:submitted:v1`}
  `;
  assert.equal(rejectedSubmissionRows.length, 1);
  await dispatchLifecycleIntent(rejectedSubmissionRows[0].id, "exh05a-rejected-submission-worker");
  const rejectedResponse = await fetch(`${baseUrl}/api/exhibitions/${rejectedApplication.exhibitionId}/exhibitors/${rejectedApplication.participationId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${fixture.organizerToken}` },
    body: JSON.stringify({ status: "rejected" }),
  });
  assert.equal(rejectedResponse.status, 200, await rejectedResponse.text());
  const rejectedRows = await prisma.$queryRaw<Array<{ id: string; event_type: string }>>`
    SELECT id, event_type FROM notification_intents
    WHERE idempotency_key = ${`exhibitor-application:${rejectedApplication.participationId}:reviewed:rejected:v1`}
  `;
  assert.equal(rejectedRows.length, 1);
  assert.equal(rejectedRows[0].event_type, "EXHIBITOR_APPLICATION_REJECTED");
  const rejectedDeliveries = await dispatchLifecycleIntent(rejectedRows[0].id, "exh05a-rejection-worker");
  assert.deepEqual(rejectedDeliveries.map((row) => row.recipient_user_id), [fixture.ownerUserId]);
  assert.ok(await prisma.notification.findFirst({ where: { userId: fixture.ownerUserId, type: "EXHIBITOR_APPLICATION_REJECTED", entityId: rejectedApplication.participationId, sourceVersion: rejectedRows[0].id } }));
});

test("EXH-05A: failed and successful stall payments notify only after their authoritative transitions", async () => {
  const fixture = reusableParticipationFixtures[0];
  assert.ok(fixture, "existing dispatcher fixture should provide a reusable exhibitor without additional signups");
  await setSubscription(fixture.organizerId, "growth-annual", "active");
  const application = await createApplicationForExistingFixture(fixture, "EXH-05A Payment Event");
  const submissionRows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM notification_intents
    WHERE idempotency_key = ${`exhibitor-application:${application.participationId}:submitted:v1`}
  `;
  assert.equal(submissionRows.length, 1);
  await dispatchLifecycleIntent(submissionRows[0].id, "exh05a-payment-submission-worker");
  const approval = await approveParticipation(baseUrl, fixture.organizerToken, application.exhibitionId, application.participationId);
  assert.equal(approval.status, 200, JSON.stringify(approval.body));
  const approvalRows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM notification_intents
    WHERE idempotency_key = ${`exhibitor-application:${application.participationId}:reviewed:approved:v1`}
  `;
  assert.equal(approvalRows.length, 1);
  await dispatchLifecycleIntent(approvalRows[0].id, "exh05a-payment-approval-worker");

  const stall = await createStall(baseUrl, fixture.organizerToken, application.exhibitionId, 4000);
  assert.equal(stall.status, 201, JSON.stringify(stall.body));
  const reserved = await selectStall(baseUrl, fixture.exhibitorToken, application.participationId, stall.body.stall.id);
  assert.equal(reserved.status, 200, JSON.stringify(reserved.body));

  const firstPayment = await initiatePayment(baseUrl, fixture.exhibitorToken, application.participationId);
  assert.equal(firstPayment.status, 201, JSON.stringify(firstPayment.body));
  const failed = await mockComplete(baseUrl, fixture.exhibitorToken, firstPayment.body.payment.id, "failure");
  assert.equal(failed.status, 200, JSON.stringify(failed.body));
  const failureRows = await prisma.$queryRaw<Array<{ id: string; event_type: string }>>`
    SELECT id, event_type FROM notification_intents
    WHERE idempotency_key = ${`stall-payment:${firstPayment.body.payment.id}:failed:v1`}
  `;
  assert.equal(failureRows.length, 1);
  assert.equal(failureRows[0].event_type, "STALL_PAYMENT_FAILED");
  const failureDeliveries = await dispatchLifecycleIntent(failureRows[0].id, "exh05a-payment-failed-worker");
  assert.deepEqual(failureDeliveries.map((row) => row.recipient_user_id), [fixture.ownerUserId]);

  const retryPayment = await initiatePayment(baseUrl, fixture.exhibitorToken, application.participationId);
  assert.equal(retryPayment.status, 201, JSON.stringify(retryPayment.body));
  const paid = await mockComplete(baseUrl, fixture.exhibitorToken, retryPayment.body.payment.id, "success");
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  const confirmedRows = await prisma.$queryRaw<Array<{ id: string; event_type: string }>>`
    SELECT id, event_type FROM notification_intents
    WHERE idempotency_key = ${`stall-payment:${retryPayment.body.payment.id}:confirmed:v1`}
  `;
  assert.equal(confirmedRows.length, 1);
  assert.equal(confirmedRows[0].event_type, "STALL_BOOKING_CONFIRMED");
  const confirmedDeliveries = await dispatchLifecycleIntent(confirmedRows[0].id, "exh05a-payment-confirmed-worker");
  assert.deepEqual(confirmedDeliveries.map((row) => row.recipient_user_id), [fixture.ownerUserId]);
  // The exhibitor also gets an email, not only the in-app notice.
  const confirmedEmails = (await getDeliveries(confirmedRows[0].id)).filter((delivery) => delivery.channel === "EMAIL");
  assert.deepEqual(confirmedEmails.map((row) => row.recipient_user_id), [fixture.ownerUserId]);
  // The receipt: the invoice of that payment, as a PDF, only for the participation the email is about.
  const [confirmedIntent] = await prisma.$queryRaw<Array<{ payload: Record<string, unknown> }>>`SELECT payload FROM notification_intents WHERE id = ${confirmedRows[0].id}`;
  const receipt = await stallInvoicePdfForEmail(confirmedIntent.payload, application.participationId);
  assert.equal(receipt.length, 1);
  assert.equal(receipt[0].content.subarray(0, 5).toString(), "%PDF-");
  assert.match(receipt[0].filename, /^ExhibitTix-invoice-INV-\d{4}-[0-9A-F]{8}\.pdf$/);
  assert.deepEqual(await stallInvoicePdfForEmail(confirmedIntent.payload, "00000000-0000-4000-8000-000000000000"), []);
  assert.ok(await prisma.notification.findFirst({ where: { userId: fixture.ownerUserId, type: "STALL_BOOKING_CONFIRMED", entityId: application.participationId, sourceVersion: confirmedRows[0].id } }));
});
