import type { EventLeadPriority, EventLeadSource, EventLeadStatus, LeadPriority, LeadSource, LeadStatus, Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { linkNewEventToExhibition } from "./eventMapping";

/**
 * Moves old exhibition leads (`leads`, one per exhibitor participation) into Event leads (`event_leads`) on the
 * exhibition's linked event, so exhibitors and organizers have one lead list and one set of lead numbers.
 *
 * Like the ticket conversion (lib/legacyTicketConversion.ts), a lead is MOVED: the old row is kept whole in
 * `legacy_lead_archive` and deleted, so nothing counts it twice, and `undoLegacyLeadConversion` puts it back exactly.
 * A lead captured from an old exhibition ticket keeps its ticket: the converted order's first ticket. When the same
 * visitor already has an Event lead for that exhibitor (captured again through the Event scanner), the two merge
 * into the existing Event lead. A follow-up date becomes an open follow-up for whoever the lead was assigned to.
 */

export type LeadConversionReport = {
  examined: number;
  converted: number;
  /** Old leads folded into an Event lead the visitor already had for that exhibitor. */
  merged: number;
  /** Exhibitions that had no Event yet and were given one so their leads could move. */
  linkedExhibitions: string[];
};

const STATUS: Record<LeadStatus, EventLeadStatus> = {
  new: "NEW",
  contacted: "CONTACTED",
  interested: "INTERESTED",
  negotiation: "NEGOTIATION",
  converted: "CONVERTED",
  lost: "LOST",
};
const PRIORITY: Record<LeadPriority, EventLeadPriority> = { low: "LOW", medium: "MEDIUM", high: "HIGH" };
const SOURCE: Record<LeadSource, EventLeadSource> = { qr_scan: "QR_SCAN", manual: "MANUAL" };

const leadInclude = {
  exhibitionExhibitor: {
    select: {
      id: true,
      exhibitorBusinessId: true,
      business: { select: { ownerId: true } },
      exhibition: true,
    },
  },
} satisfies Prisma.LeadInclude;

/** The Event ticket that stands for the old booking a lead was captured from (the booking itself is archived). */
async function ticketForArchivedBooking(tx: Prisma.TransactionClient, leadId: string): Promise<{ id: string; attendeeName: string } | null> {
  const archives = await tx.$queryRaw<Array<{ order_id: string }>>`
    SELECT "order_id" FROM "legacy_ticket_booking_archive" WHERE "leads" @> ${JSON.stringify([{ id: leadId }])}::jsonb LIMIT 1`;
  if (!archives.length) return null;
  return tx.eventTicket.findFirst({
    where: { eventTicketOrderId: archives[0].order_id },
    orderBy: [{ legacyQrCode: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }, { id: "asc" }],
    select: { id: true, attendeeName: true },
  });
}

async function convertOne(tx: Prisma.TransactionClient, leadId: string): Promise<{ merged: boolean; linkedExhibition: string | null }> {
  const lead = await tx.lead.findUniqueOrThrow({ where: { id: leadId }, include: leadInclude });
  const participation = lead.exhibitionExhibitor;
  let eventId = participation.exhibition.eventId;
  let linkedExhibition: string | null = null;
  if (!eventId) {
    await linkNewEventToExhibition(tx, participation.exhibition);
    eventId = (await tx.exhibition.findUniqueOrThrow({ where: { id: participation.exhibition.id }, select: { eventId: true } })).eventId!;
    linkedExhibition = participation.exhibition.id;
  }

  const ticket = await ticketForArchivedBooking(tx, lead.id);
  const existing = ticket
    ? await tx.eventLead.findFirst({
        where: { eventId, exhibitorBusinessId: participation.exhibitorBusinessId, ticketId: ticket.id },
        select: { id: true },
      })
    : null;

  let eventLeadId: string;
  if (existing) {
    eventLeadId = existing.id;
    if (lead.notes) {
      const author = lead.capturedByUserId ?? lead.assignedToUserId ?? participation.business.ownerId;
      await tx.eventLeadInteraction.create({ data: { leadId: existing.id, type: "NOTE", note: lead.notes, createdByUserId: author, createdAt: lead.updatedAt } });
    }
  } else {
    const created = await tx.eventLead.create({
      data: {
        eventId,
        exhibitorBusinessId: participation.exhibitorBusinessId,
        exhibitionExhibitorId: participation.id,
        ticketId: ticket?.id ?? null,
        visitorName: lead.visitorName ?? ticket?.attendeeName ?? "Visitor",
        visitorEmail: lead.visitorEmail,
        visitorPhone: lead.visitorPhone,
        source: SOURCE[lead.source],
        status: STATUS[lead.status],
        priority: PRIORITY[lead.priority],
        notes: lead.notes,
        assignedToUserId: lead.assignedToUserId,
        capturedByUserId: lead.capturedByUserId,
        capturedAt: lead.capturedAt,
        createdAt: lead.createdAt,
        updatedAt: lead.updatedAt,
      },
      select: { id: true },
    });
    eventLeadId = created.id;
  }
  if (lead.followUpDate) {
    await tx.eventLeadFollowUp.create({
      data: {
        leadId: eventLeadId,
        assignedToUserId: lead.assignedToUserId ?? lead.capturedByUserId ?? participation.business.ownerId,
        dueAt: lead.followUpDate,
      },
    });
  }

  const { exhibitionExhibitor: _participation, ...row } = lead;
  await tx.legacyLeadArchive.create({
    data: { id: lead.id, eventLeadId, createdEventLead: !existing, lead: JSON.parse(JSON.stringify(row)) as Prisma.InputJsonValue },
  });
  await tx.lead.delete({ where: { id: lead.id } });
  return { merged: !!existing, linkedExhibition };
}

export async function convertLegacyLeads(options: { exhibitionId?: string } = {}): Promise<LeadConversionReport> {
  const report: LeadConversionReport = { examined: 0, converted: 0, merged: 0, linkedExhibitions: [] };
  const leads = await prisma.lead.findMany({
    where: options.exhibitionId ? { exhibitionExhibitor: { exhibitionId: options.exhibitionId } } : {},
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  for (const { id } of leads) {
    report.examined += 1;
    const result = await prisma.$transaction((tx) => convertOne(tx, id), { timeout: 60_000 });
    report.converted += 1;
    if (result.merged) report.merged += 1;
    if (result.linkedExhibition && !report.linkedExhibitions.includes(result.linkedExhibition)) report.linkedExhibitions.push(result.linkedExhibition);
  }
  return report;
}

/** Puts archived leads back exactly and removes the Event leads (and follow-ups) the conversion created for them. */
export async function undoLegacyLeadConversion(options: { exhibitionId?: string } = {}) {
  const archived = await prisma.legacyLeadArchive.findMany({ orderBy: { archivedAt: "desc" } });
  let restored = 0;
  for (const entry of archived) {
    const lead = entry.lead as unknown as Prisma.LeadUncheckedCreateInput;
    if (options.exhibitionId) {
      const inExhibition = await prisma.exhibitionExhibitor.count({ where: { id: lead.exhibitionExhibitorId, exhibitionId: options.exhibitionId } });
      if (!inExhibition) continue;
    }
    await prisma.$transaction(async (tx) => {
      if (entry.createdEventLead) {
        await tx.eventLead.deleteMany({ where: { id: entry.eventLeadId } });
      } else {
        if (lead.followUpDate) {
          await tx.eventLeadFollowUp.deleteMany({ where: { leadId: entry.eventLeadId, dueAt: new Date(lead.followUpDate as string), status: "OPEN" } });
        }
        if (lead.notes) {
          await tx.eventLeadInteraction.deleteMany({ where: { leadId: entry.eventLeadId, type: "NOTE", note: lead.notes, createdAt: new Date(lead.updatedAt as string) } });
        }
      }
      // The booking it pointed at may itself still be converted (archived); the ticket undo relinks it.
      const bookingExists = lead.ticketBookingId ? await tx.ticketBooking.count({ where: { id: lead.ticketBookingId } }) : 0;
      await tx.lead.create({ data: { ...lead, ticketBookingId: bookingExists ? lead.ticketBookingId : null } });
      await tx.legacyLeadArchive.delete({ where: { id: entry.id } });
    }, { timeout: 60_000 });
    restored += 1;
  }
  return { leads: restored };
}

/**
 * Converts whatever old leads are left when the API starts (after the ticket conversion, so captured tickets are
 * found). One API instance does it under a transaction-scoped advisory lock. Returns null when there was nothing
 * to do or another instance is on it.
 */
export async function convertRemainingLegacyLeads(options: { exhibitionId?: string } = {}): Promise<LeadConversionReport | null> {
  const where = options.exhibitionId ? { exhibitionExhibitor: { exhibitionId: options.exhibitionId } } : {};
  if ((await prisma.lead.count({ where })) === 0) return null;
  return prisma.$transaction(
    async (tx) => {
      const [{ locked }] = await tx.$queryRaw<Array<{ locked: boolean }>>`SELECT pg_try_advisory_xact_lock(4120872) AS "locked"`;
      if (!locked) return null;
      return convertLegacyLeads(options);
    },
    { maxWait: 10_000, timeout: 60 * 60_000 },
  );
}
