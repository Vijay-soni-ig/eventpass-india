import type { RegistrationReportFrequency } from "@prisma/client";
import { prisma } from "./prisma";
import { logAudit } from "./audit";
import { organizerIdsWithPermission } from "./access";
import { eventHasEnded } from "./eventLifecycle";
import { buildRegistrationsCsv } from "./registrationCsv";
import { sendEmailToAddress } from "./notificationProviders";

const DAY_MS = 24 * 60 * 60 * 1000;
// 08:00 India time. Reports land at the start of the organizer's working day.
const SEND_HOUR_UTC = 2;
const SEND_MINUTE_UTC = 30;

/** The next send slot strictly after `now`: every day, or every Monday, at 08:00 IST. */
export function nextRunAfter(now: Date, frequency: RegistrationReportFrequency): Date {
  const slot = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), SEND_HOUR_UTC, SEND_MINUTE_UTC));
  if (slot.getTime() <= now.getTime()) slot.setTime(slot.getTime() + DAY_MS);
  if (frequency === "WEEKLY") {
    while (slot.getUTCDay() !== 1) slot.setTime(slot.getTime() + DAY_MS);
  }
  return slot;
}

export type ReportOutcome = { ok: true; count: number } | { ok: false; reason: string; disabled?: boolean };

function appBaseUrl() {
  return (process.env.APP_BASE_URL ?? "http://localhost:5173").replace(/\/$/, "");
}

/**
 * Email one schedule's CSV to its owner right now. Access is re-checked on every send, so a
 * report never goes to someone who has since lost access to the event; in that case, or when
 * the event is archived or over, the schedule is switched off instead of retrying forever.
 */
export async function sendScheduledReport(scheduleId: string, now = new Date()): Promise<ReportOutcome> {
  const schedule = await prisma.eventRegistrationReportSchedule.findUnique({
    where: { id: scheduleId },
    include: {
      user: true,
      event: { select: { id: true, title: true, organizerId: true, archivedAt: true, status: true, startDate: true, endDate: true } },
    },
  });
  if (!schedule) return { ok: false, reason: "Schedule not found" };

  const stop = async (reason: string): Promise<ReportOutcome> => {
    await prisma.eventRegistrationReportSchedule.update({ where: { id: schedule.id }, data: { enabled: false, lastError: reason } });
    return { ok: false, reason, disabled: true };
  };

  if (schedule.event.archivedAt) return stop("The event was archived");
  if (eventHasEnded(schedule.event, now)) return stop("The event has ended");
  const organizerIds = await organizerIdsWithPermission(schedule.user, "registration:view");
  if (!organizerIds.includes(schedule.event.organizerId)) return stop("You no longer have access to this event's registrations");

  const { csv, count } = await buildRegistrationsCsv({ eventId: schedule.event.id });
  const counts = await prisma.eventRegistration.groupBy({ by: ["status"], where: { eventId: schedule.event.id }, _count: { _all: true } });
  const summary = counts.map((row) => `${row._count._all} ${row.status.toLowerCase()}`).join(", ") || "no registrations yet";
  const slug = schedule.event.title.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase().slice(0, 50) || "event";

  const result = await sendEmailToAddress({
    to: schedule.user.email,
    content: {
      title: `Registrations report: ${schedule.event.title}`,
      body: `Your ${schedule.frequency.toLowerCase()} registrations report for ${schedule.event.title} is attached as a CSV.\n\nRight now: ${summary}.\n\nYou can turn this report off any time from the Registrations page.`,
      actionUrl: `${appBaseUrl()}/organizer/registrations?eventId=${schedule.event.id}`,
    },
    attachments: [{ filename: `registrations-${slug}-${now.toISOString().slice(0, 10)}.csv`, content: Buffer.from(csv, "utf-8") }],
  });

  if (!result.success) {
    await prisma.eventRegistrationReportSchedule.update({ where: { id: schedule.id }, data: { lastError: result.error ?? "Email could not be sent" } });
    return { ok: false, reason: result.error ?? "Email could not be sent" };
  }

  await prisma.eventRegistrationReportSchedule.update({ where: { id: schedule.id }, data: { lastSentAt: now, lastError: null } });
  await logAudit({
    actorUserId: schedule.userId,
    action: "eventRegistration.reportEmailed",
    entityType: "Event",
    entityId: schedule.event.id,
    metadata: { eventId: schedule.event.id, scheduleId: schedule.id, count },
  });
  return { ok: true, count };
}

/**
 * Send every schedule that is due. A schedule is claimed (its next slot moved forward) with a
 * compare-and-set before sending, so several API processes can run this without double-sending.
 */
export async function runDueRegistrationReports(now = new Date(), limit = 50): Promise<{ due: number; sent: number; failed: number }> {
  const due = await prisma.eventRegistrationReportSchedule.findMany({
    where: { enabled: true, nextRunAt: { lte: now } },
    orderBy: { nextRunAt: "asc" },
    take: limit,
    select: { id: true, frequency: true, nextRunAt: true },
  });
  let sent = 0;
  let failed = 0;
  for (const schedule of due) {
    const claimed = await prisma.eventRegistrationReportSchedule.updateMany({
      where: { id: schedule.id, enabled: true, nextRunAt: schedule.nextRunAt },
      data: { nextRunAt: nextRunAfter(now, schedule.frequency) },
    });
    if (claimed.count !== 1) continue;
    try {
      const outcome = await sendScheduledReport(schedule.id, now);
      if (outcome.ok) sent += 1;
      else failed += 1;
    } catch (error) {
      failed += 1;
      await prisma.eventRegistrationReportSchedule
        .update({ where: { id: schedule.id }, data: { lastError: error instanceof Error ? error.message.slice(0, 300) : "Unexpected error" } })
        .catch(() => undefined);
    }
  }
  return { due: due.length, sent, failed };
}
