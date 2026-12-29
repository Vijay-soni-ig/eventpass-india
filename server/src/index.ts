import { runAutoPayouts } from "./lib/organizerLedger";
import { sendOpsAlert } from "./lib/opsAlert";
import { runRetention } from "./lib/retention";
import { runDueRegistrationReports } from "./lib/registrationReports";
import { runStuckPaymentCheck } from "./lib/stuckPayments";
import { app } from "./app";
import { prisma } from "./lib/prisma";
import { expireEventTicketReservations } from "./lib/eventTicketReservationExpiry";
import { closeExpiredDirectTicketPayments } from "./lib/directPayments";
import { closeExpiredSeatGroups } from "./lib/seatGroups";
import { endLapsedPlans } from "./lib/planExpiry";
import { convertRemainingLegacyTicketBookings } from "./lib/legacyTicketConversion";
import { convertRemainingLegacyLeads } from "./lib/legacyLeadConversion";
import { expireUnpaidBanners } from "./lib/bannerSlots";
import { assertRateLimitTopology } from "./lib/rateLimitTopology";
import { assertMalwareScanConfig } from "./lib/malwareScanner";
import { assertDatabaseTimezoneUtc } from "./lib/databaseTimezone";
import { assertStartupConfig } from "./lib/startupConfig";
import { releaseAbandonedStallPayments } from "./lib/stallRelease";
import { runStallPlanTick } from "./lib/stallPlanRelease";
import { backgroundJobEnabled } from "./lib/backgroundJobs";

assertRateLimitTopology();
assertMalwareScanConfig();
// Email links (password reset, team invites) need a real public web URL; fails in production if not.
assertStartupConfig();

// Fail fast (production) / warn (dev) on a non-UTC database: it breaks hold-expiry inventory maths.
void assertDatabaseTimezoneUtc().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

const PORT = process.env.PORT ? Number(process.env.PORT) : 4000;
const server = app.listen(PORT, () => {
  console.log(`API server listening on port ${PORT}`);
});

// Old exhibition bookings left from before the one ticket system become Event ticket orders (undo:
// `npm run tickets:convert-legacy -- --undo`). Runs in the background so the API is ready meanwhile.
// Old exhibition leads then move into Event leads (after the tickets, so a lead finds its converted ticket).
void convertRemainingLegacyTicketBookings()
  .then((report) => {
    if (!report) return;
    console.log(JSON.stringify({
      event: "legacy_ticket_bookings_converted",
      converted: report.converted,
      alreadyConverted: report.alreadyConverted,
      skipped: report.skipped,
      totalsMatch: JSON.stringify(report.before) === JSON.stringify(report.after),
    }));
  })
  .catch((error) => {
    console.error(JSON.stringify({ event: "legacy_ticket_booking_conversion_failed", error: error instanceof Error ? error.message : String(error) }));
  })
  .then(() => convertRemainingLegacyLeads())
  .then((report) => {
    if (!report) return;
    console.log(JSON.stringify({
      event: "legacy_leads_converted",
      examined: report.examined,
      converted: report.converted,
      merged: report.merged,
      linkedExhibitions: report.linkedExhibitions.length,
    }));
  })
  .catch((error) => {
    console.error(JSON.stringify({ event: "legacy_leads_conversion_failed", error: error instanceof Error ? error.message : String(error) }));
  });

let shuttingDown = false;

// Reservation expiry remains an explicitly enabled API-process task. Notification
// delivery runs in the dedicated server/src/notificationWorker.ts process so
// API replicas do not each start their own dispatcher loop.
let reservationExpiryInterval: ReturnType<typeof setInterval> | null = null;
let reservationExpiryRunning = false;

if (backgroundJobEnabled("EVENT_TICKET_RESERVATION_EXPIRY_ENABLED")) {
  const intervalMs = Math.max(10_000, Number(process.env.EVENT_TICKET_RESERVATION_EXPIRY_INTERVAL_MS) || 30_000);
  const batchSize = Math.min(Math.max(Number(process.env.EVENT_TICKET_RESERVATION_EXPIRY_BATCH_SIZE) || 500, 1), 5000);

  let lastAbandonedStallRun = 0;
  const runReservationExpiry = async () => {
    if (reservationExpiryRunning || shuttingDown) return;
    reservationExpiryRunning = true;
    try {
      const result = await expireEventTicketReservations({ batchSize });
      if (result.expiredCount > 0) {
        console.log(JSON.stringify({
          event: "event_ticket_reservation_expiry",
          expiredCount: result.expiredCount,
        }));
      }
      const groupsClosed = await closeExpiredSeatGroups();
      if (groupsClosed > 0) console.log(JSON.stringify({ event: "seat_group_expiry", closedCount: groupsClosed }));
      // Direct UPI orders whose reference never came or that the organizer never confirmed.
      const directClosed = await closeExpiredDirectTicketPayments({ batchSize: Math.min(batchSize, 1000) });
      if (directClosed > 0) {
        console.log(JSON.stringify({ event: "direct_payment_expiry", closedCount: directClosed }));
      }
      // Stalls kept by a checkout nobody finished. Asks the gateway about each, so only every five minutes.
      if (Date.now() - lastAbandonedStallRun >= 5 * 60_000) {
        lastAbandonedStallRun = Date.now();
        const stallsFreed = await releaseAbandonedStallPayments();
        if (stallsFreed > 0) console.log(JSON.stringify({ event: "abandoned_stall_payment_expiry", releasedCount: stallsFreed }));
      }
      // Payment plans: reminders, and the organizer's rule for a missed part.
      const planRun = await runStallPlanTick();
      if (planRun.reminded + planRun.released > 0) console.log(JSON.stringify({ event: "stall_payment_plans", ...planRun }));
      // Paid plans whose 12-month period is over go back to Free (or another live purchase).
      const plans = await endLapsedPlans({ batchSize });
      if (plans.endedCount > 0) {
        console.log(JSON.stringify({
          event: "plan_period_end",
          endedCount: plans.endedCount,
        }));
      }
      // Approved banners nobody paid for in time free their slider position.
      const banners = await expireUnpaidBanners();
      if (banners > 0) {
        console.log(JSON.stringify({ event: "homepage_banner_payment_expiry", expiredCount: banners }));
      }
    } catch (error) {
      console.error("Event ticket reservation expiry failed:", error); void sendOpsAlert({ kind: "background_job", key: "background_job:reservation_expiry", summary: "Background job failed: reservation_expiry", details: { job: "reservation_expiry", errorName: error instanceof Error ? error.name : "unknown" } });
    } finally {
      reservationExpiryRunning = false;
    }
  };

  console.log(`Event ticket reservation expiry enabled (intervalMs=${intervalMs}, batchSize=${batchSize})`);
  reservationExpiryInterval = setInterval(() => void runReservationExpiry(), intervalMs);
  void runReservationExpiry();
}


// Weekly payouts for organizers who opted in. Off unless enabled; checks every 6 hours and never makes more than
// one automatic payout per organizer a week (lib/organizerLedger.ts runAutoPayouts).
let autoPayoutInterval: ReturnType<typeof setInterval> | null = null;
let autoPayoutRunning = false;
if (backgroundJobEnabled("AUTO_PAYOUTS_ENABLED")) {
  const runAutoPayoutJob = async () => {
    if (autoPayoutRunning || shuttingDown) return;
    autoPayoutRunning = true;
    try {
      const result = await runAutoPayouts();
      if (result.created > 0 || result.failed > 0) console.log(JSON.stringify({ event: "auto_payouts_run", ...result }));
    } catch (error) {
      console.error("Auto payout run failed:", error);
    } finally {
      autoPayoutRunning = false;
    }
  };
  console.log("Weekly payouts job enabled (checks every 6 hours)");
  autoPayoutInterval = setInterval(() => void runAutoPayoutJob(), 6 * 60 * 60 * 1000);
  void runAutoPayoutJob();
}

// Daily clean-up of data past its retention period (DPDP). Off unless enabled, like the task above.
let retentionInterval: ReturnType<typeof setInterval> | null = null;
if (backgroundJobEnabled("DATA_RETENTION_ENABLED")) {
  const runDataRetention = async () => {
    if (shuttingDown) return;
    try {
      const result = await runRetention();
      console.log(JSON.stringify({ event: "data_retention_run", ...result }));
    } catch (error) {
      console.error("Data retention run failed:", error); void sendOpsAlert({ kind: "background_job", key: "background_job:data_retention", summary: "Background job failed: data_retention", details: { job: "data_retention", errorName: error instanceof Error ? error.name : "unknown" } });
    }
  };
  console.log("Data retention job enabled (daily)");
  retentionInterval = setInterval(() => void runDataRetention(), 24 * 60 * 60 * 1000);
  void runDataRetention();
}

// "Charged but not confirmed" check: every 10 minutes, ask the gateway whether an order that has sat unpaid here
// actually holds a captured payment. Read only for money; flags it and emails OPS_ALERT_EMAIL (lib/stuckPayments.ts).
// On by default whenever the real gateway is configured; set STUCK_PAYMENT_CHECK_ENABLED=false to turn it off.
let stuckPaymentInterval: ReturnType<typeof setInterval> | null = null;
let stuckPaymentRunning = false;
if (process.env.PAYMENT_PROVIDER?.toLowerCase() === "razorpay" && process.env.STUCK_PAYMENT_CHECK_ENABLED !== "false") {
  const runStuckCheck = async () => {
    if (stuckPaymentRunning || shuttingDown) return;
    stuckPaymentRunning = true;
    try {
      const flagged = await runStuckPaymentCheck();
      if (flagged > 0) console.log(JSON.stringify({ event: "stuck_payments_flagged", count: flagged }));
    } catch (error) {
      console.error("Stuck payment check failed:", error); void sendOpsAlert({ kind: "background_job", key: "background_job:stuck_payments", summary: "Background job failed: stuck_payments", details: { job: "stuck_payments", errorName: error instanceof Error ? error.name : "unknown" } });
    } finally {
      stuckPaymentRunning = false;
    }
  };
  console.log("Stuck payment check enabled (every 10 minutes)");
  stuckPaymentInterval = setInterval(() => void runStuckCheck(), 10 * 60 * 1000);
}

// Emailed registration reports (CSV). Off unless enabled; checks every 15 minutes for schedules that are due.
let registrationReportInterval: ReturnType<typeof setInterval> | null = null;
let registrationReportRunning = false;
if (backgroundJobEnabled("REGISTRATION_REPORTS_ENABLED")) {
  const runRegistrationReports = async () => {
    if (registrationReportRunning || shuttingDown) return;
    registrationReportRunning = true;
    try {
      const result = await runDueRegistrationReports();
      if (result.due > 0) console.log(JSON.stringify({ event: "registration_reports_run", ...result }));
    } catch (error) {
      console.error("Registration reports run failed:", error); void sendOpsAlert({ kind: "background_job", key: "background_job:registration_reports", summary: "Background job failed: registration_reports", details: { job: "registration_reports", errorName: error instanceof Error ? error.name : "unknown" } });
    } finally {
      registrationReportRunning = false;
    }
  };
  console.log("Registration report emails enabled (every 15 minutes)");
  registrationReportInterval = setInterval(() => void runRegistrationReports(), 15 * 60 * 1000);
  void runRegistrationReports();
}

async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}; shutting down gracefully`);

  if (reservationExpiryInterval) clearInterval(reservationExpiryInterval);
  if (retentionInterval) clearInterval(retentionInterval);
  if (autoPayoutInterval) clearInterval(autoPayoutInterval);
  if (registrationReportInterval) clearInterval(registrationReportInterval);
  if (stuckPaymentInterval) clearInterval(stuckPaymentInterval);

  server.close(async () => {
    try {
      await prisma.$disconnect();
      process.exit(0);
    } catch (error) {
      console.error("Database disconnect failed:", error);
      process.exit(1);
    }
  });

  setTimeout(() => {
    console.error("Graceful shutdown timed out");
    process.exit(1);
  }, 10000).unref();
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));