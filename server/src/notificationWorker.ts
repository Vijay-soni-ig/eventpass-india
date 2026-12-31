import { randomUUID } from "crypto";
import { prisma } from "./lib/prisma";
import { runDispatcherTick } from "./lib/notificationDispatcher";
import { getNotificationWorkerConfig } from "./lib/notificationWorkerConfig";
import { runEventCancellationTick } from "./lib/eventCancellation";
import { runEventReminderTick } from "./lib/eventReminders";
import { runFeedbackDigestTick, runFeedbackReminderTick, runFeedbackRequestTick } from "./lib/eventFeedback";
import { runAbandonedCheckoutTick } from "./lib/abandonedCheckout";
import { runOrganizerNudgeTick } from "./lib/organizerNudges";
import { runOrganizerPendingReminderTick } from "./lib/organizerPendingReminders";
import { runExhibitorFollowerTick } from "./lib/exhibitorFollowers";
import { runOrganizerDailySummaryTick, runOrganizerStockAlertTick } from "./lib/organizerAlerts";
import { runAdminDigestTick } from "./lib/adminDigest";
import { runWaitlistTick } from "./lib/ticketWaitlist";
import { runSaleAlertTick } from "./lib/saleAlerts";
import { runWeeklyEventsTick } from "./lib/weeklyEvents";

async function main(): Promise<void> {
  const { intervalMs } = getNotificationWorkerConfig();
  const workerId = "notification-worker-" + randomUUID();
  let shuttingDown = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let activeTick: Promise<void> | null = null;
  let lastHeartbeatAt = 0;

  console.log(JSON.stringify({
    event: "notification_worker_started",
    workerId,
    intervalMs,
    emailProvider: "resend",
  }));

  const scheduleNext = () => {
    if (!shuttingDown) timer = setTimeout(() => void runTick(), intervalMs);
  };

  const runTick = async () => {
    if (shuttingDown || activeTick) return;
    activeTick = (async () => {
      const startedAt = Date.now();
      try {
        // Event cancellations are normally started by the API right after the
        // cancel request; this resumes any whose runner stopped (deploy, crash).
        // It runs before the dispatcher so its notices go out in the same tick.
        let cancellationsResumed = 0;
        try {
          cancellationsResumed = await runEventCancellationTick(workerId);
        } catch (error) {
          console.error(JSON.stringify({
            event: "event_cancellation_tick_failed",
            workerId,
            message: error instanceof Error ? error.message : "Unknown event cancellation error",
          }));
        }
        if (cancellationsResumed > 0) {
          console.log(JSON.stringify({ event: "event_cancellation_resumed", workerId, count: cancellationsResumed }));
        }
        // Day-before and morning-of reminders; queued here, delivered by the dispatcher just below.
        try {
          const reminders = await runEventReminderTick();
          if (reminders > 0) console.log(JSON.stringify({ event: "event_reminders_queued", workerId, count: reminders }));
          // The morning after an event: ask the people who went how it was.
          const feedback = await runFeedbackRequestTick();
          if (feedback > 0) console.log(JSON.stringify({ event: "event_feedback_requests_queued", workerId, count: feedback }));
          // Three days later, one follow-up to the people who have not answered yet.
          const feedbackReminders = await runFeedbackReminderTick();
          if (feedbackReminders > 0) console.log(JSON.stringify({ event: "event_feedback_reminders_queued", workerId, count: feedbackReminders }));
          // 09:00 where each event is: the organizer's summary of yesterday's new answers.
          const digests = await runFeedbackDigestTick();
          if (digests > 0) console.log(JSON.stringify({ event: "event_feedback_digests_queued", workerId, count: digests }));
        } catch (error) {
          console.error(JSON.stringify({
            event: "event_reminder_tick_failed",
            workerId,
            message: error instanceof Error ? error.message : "Unknown event reminder error",
          }));
        }
        // Once-only "you left tickets behind" notes for holds that ran out unpaid.
        try {
          const left = await runAbandonedCheckoutTick();
          if (left > 0) console.log(JSON.stringify({ event: "abandoned_checkout_reminders_queued", workerId, count: left }));
        } catch (error) {
          console.error(JSON.stringify({ event: "abandoned_checkout_tick_failed", workerId, message: error instanceof Error ? error.message : "Unknown error" }));
        }
        // Two once-only getting-started tips for new organizers (checks at most every ten minutes).
        try {
          const nudged = await runOrganizerNudgeTick();
          if (nudged > 0) console.log(JSON.stringify({ event: "organizer_nudges_queued", workerId, count: nudged }));
        } catch (error) {
          console.error(JSON.stringify({ event: "organizer_nudge_tick_failed", workerId, message: error instanceof Error ? error.message : "Unknown error" }));
        }
        // Weekly reminder to organizers who have exhibitor applications or refund requests waiting 3+ days (checks hourly).
        try {
          const reminded = await runOrganizerPendingReminderTick();
          if (reminded > 0) console.log(JSON.stringify({ event: "organizer_pending_reminders_queued", workerId, count: reminded }));
        } catch (error) {
          console.error(JSON.stringify({ event: "organizer_pending_reminder_tick_failed", workerId, message: error instanceof Error ? error.message : "Unknown error" }));
        }
        // Organizer alerts: tickets or stalls nearly gone (every five minutes) and yesterday's summary at 09:00.
        try {
          const stock = await runOrganizerStockAlertTick();
          const summaries = await runOrganizerDailySummaryTick();
          if (stock + summaries > 0) console.log(JSON.stringify({ event: "organizer_alerts_queued", workerId, stock, summaries }));
        } catch (error) {
          console.error(JSON.stringify({ event: "organizer_alert_tick_failed", workerId, message: error instanceof Error ? error.message : "Unknown error" }));
        }
        // "What is waiting for you" email to the operators (checks every 15 minutes, sends rarely).
        try {
          const digest = await runAdminDigestTick();
          if (digest) console.log(JSON.stringify({ event: "admin_digest_sent", workerId }));
        } catch (error) {
          console.error(JSON.stringify({ event: "admin_digest_tick_failed", workerId, message: error instanceof Error ? error.message : "Unknown error" }));
        }
        // Tell waiting people when a sold-out ticket frees up.
        try {
          const told = await runWaitlistTick();
          if (told > 0) console.log(JSON.stringify({ event: "waitlist_notices_queued", workerId, count: told }));
        } catch (error) {
          console.error(JSON.stringify({ event: "waitlist_tick_failed", workerId, message: error instanceof Error ? error.message : "Unknown error" }));
        }
        // An exhibitor somebody follows got a place at an expo.
        try {
          const told = await runExhibitorFollowerTick();
          if (told > 0) console.log(JSON.stringify({ event: "exhibitor_follower_notices_queued", workerId, count: told }));
        } catch (error) {
          console.error(JSON.stringify({ event: "exhibitor_follower_tick_failed", workerId, message: error instanceof Error ? error.message : "Unknown error" }));
        }
        // "Notify me when sales open": one email each once an event's tickets go on sale.
        try {
          const told = await runSaleAlertTick();
          if (told > 0) console.log(JSON.stringify({ event: "sale_alert_notices_queued", workerId, count: told }));
        } catch (error) {
          console.error(JSON.stringify({ event: "sale_alert_tick_failed", workerId, message: error instanceof Error ? error.message : "Unknown error" }));
        }
        // "Your weekend plan": Thursdays from 10:00 in India, a few people per tick so ticket emails never wait for it.
        try {
          const sent = await runWeeklyEventsTick();
          if (sent > 0) console.log(JSON.stringify({ event: "weekly_events_sent", workerId, count: sent }));
        } catch (error) {
          console.error(JSON.stringify({ event: "weekly_events_tick_failed", workerId, message: error instanceof Error ? error.message : "Unknown error" }));
        }
        const result = await runDispatcherTick(workerId);
        const now = Date.now();
        if (result.intentsProcessed > 0 || result.deliveriesProcessed > 0 || now - lastHeartbeatAt >= 60_000) {
          console.log(JSON.stringify({
            event: "notification_worker_heartbeat",
            workerId,
            intentsProcessed: result.intentsProcessed,
            deliveriesProcessed: result.deliveriesProcessed,
            durationMs: now - startedAt,
          }));
          lastHeartbeatAt = now;
        }
      } catch (error) {
        console.error(JSON.stringify({
          event: "notification_worker_tick_failed",
          workerId,
          message: error instanceof Error ? error.message : "Unknown dispatcher error",
        }));
      }
    })();

    try {
      await activeTick;
    } finally {
      activeTick = null;
      scheduleNext();
    }
  };

  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (timer) clearTimeout(timer);
    console.log(JSON.stringify({ event: "notification_worker_stopping", workerId, signal }));
    try {
      if (activeTick) await activeTick;
      await prisma.$disconnect();
      console.log(JSON.stringify({ event: "notification_worker_stopped", workerId }));
      process.exitCode = 0;
    } catch (error) {
      console.error("Notification worker shutdown failed:", error);
      process.exitCode = 1;
    }
  };

  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("SIGINT", () => void shutdown("SIGINT"));
  await runTick();
}

main().catch(async (error) => {
  console.error("Notification worker failed to start:", error);
  await prisma.$disconnect().catch(() => undefined);
  process.exitCode = 1;
});
