import { randomBytes } from "node:crypto";
import { Router } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { logAudit } from "../lib/audit";
import { deleteRecordFiles } from "../lib/expoRecord";
import { revokeAllUserSessions } from "../lib/authSession";
import { sendEmailToAddress } from "../lib/notificationProviders";
import { emailProven, ownOrders, ownTickets } from "../lib/unprovenEmail";
import { requireAuth, requirePlatformAdmin } from "../middleware/auth";
import { dataRequestRateLimit, platformAdminMutationRateLimit } from "../middleware/rateLimit";

/**
 * DPDP data-principal rights.
 *  - /api/auth/data-export, /data-requests: the signed-in person's own data.
 *  - /api/platform/data-requests: super-admin queue that completes erasure.
 * Erasure anonymises the person; payment, order and tax records are retained
 * (legal retention) but no longer name them.
 */
export const dataRightsRouter = Router();
export const dataRequestsAdminRouter = Router();

dataRightsRouter.get("/data-export", requireAuth, dataRequestRateLimit, async (req, res) => {
  const userId = req.user!.id;
  const [user, eventTicketOrders, eventTicketReservations, dataRequests, consents, eventRegistrations, eventTickets, newsletter, eventFeedback, expoRecord, stallOrders, weekendPlan] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, fullName: true, phone: true, userType: true, createdAt: true, termsAcceptedAt: true },
    }),
    prisma.eventTicketOrder.findMany({
      where: { userId, ...ownOrders(req.user!) },
      select: { id: true, eventId: true, quantity: true, totalAmount: true, currency: true, status: true, createdAt: true, counterSale: { select: { reference: true } } },
    }),
    prisma.eventTicketReservation.findMany({
      where: { userId, ...(emailProven(req.user!) ? {} : { NOT: { order: { is: { counterSale: { isNot: null } } } } }) },
      select: { id: true, eventId: true, attendeeName: true, attendeeEmail: true, attendeePhone: true, quantity: true, status: true, createdAt: true },
    }),
    prisma.dataRequest.findMany({
      where: { userId },
      select: { id: true, type: true, status: true, reason: true, createdAt: true, resolvedAt: true },
      orderBy: { createdAt: "desc" },
    }),
    prisma.consentRecord.findMany({ where: { userId }, select: { purpose: true, version: true, source: true, acceptedAt: true }, orderBy: { acceptedAt: "desc" } }),
    // Registrations made while signed in, plus guest registrations made with this account's email.
    prisma.user.findUnique({ where: { id: userId }, select: { email: true } }).then((account) => prisma.eventRegistration.findMany({
      where: { OR: [{ userId }, ...(account ? [{ email: { equals: account.email, mode: "insensitive" as const } }] : [])] },
      select: { id: true, eventId: true, fullName: true, email: true, phone: true, companyName: true, status: true, source: true, consentAccepted: true, registeredAt: true, confirmedAt: true, cancelledAt: true },
      orderBy: { registeredAt: "desc" },
    })),
    prisma.eventTicket.findMany({
      where: { userId, ...ownTickets(req.user!) },
      select: { id: true, eventId: true, attendeeName: true, attendeeEmail: true, attendeePhone: true, status: true, issuedAt: true, checkedInAt: true },
      orderBy: { issuedAt: "desc" },
    }),
    // The guides and updates list is keyed by email (stored in lower case), not by account.
    prisma.newsletterSubscriber.findUnique({
      where: { email: req.user!.email.toLowerCase() },
      select: { email: true, source: true, consentText: true, consentAt: true, unsubscribedAt: true },
    }),
    prisma.eventFeedback.findMany({ where: { userId }, select: { eventId: true, rating: true, comment: true, createdAt: true, updatedAt: true }, orderBy: { createdAt: "desc" } }),
    // The photos themselves are in the record's own download; here is when each was added.
    prisma.expoRecordStall.findMany({ where: { userId, removedAt: null }, select: { eventId: true, note: true, createdAt: true, updatedAt: true, business: { select: { companyName: true } }, photos: { select: { createdAt: true } } }, orderBy: { createdAt: "desc" } }),
    prisma.stallOrder.findMany({ where: { userId }, select: { number: true, customerName: true, lines: true, total: true, status: true, createdAt: true, shop: { select: { eventId: true, business: { select: { companyName: true } } } } }, orderBy: { createdAt: "desc" } }),
    prisma.weeklyEventsSubscriber.findUnique({
      where: { email: req.user!.email.toLowerCase() },
      select: { email: true, city: true, consentText: true, consentAt: true, confirmedAt: true, unsubscribedAt: true },
    }),
  ]);
  await logAudit({ actorUserId: userId, action: "privacy.data_exported", entityType: "User", entityId: userId });
  res.setHeader("Content-Disposition", 'attachment; filename="my-exhibittix-data.json"');
  res.json({ exportedAt: new Date().toISOString(), user, eventTicketOrders, eventTicketReservations, eventRegistrations, eventTickets, dataRequests, consents, newsletter, weekendPlan, eventFeedback, expoRecord, stallOrders });
});

dataRightsRouter.get("/data-requests", requireAuth, async (req, res) => {
  const requests = await prisma.dataRequest.findMany({
    where: { userId: req.user!.id },
    select: { id: true, type: true, status: true, reason: true, createdAt: true, resolvedAt: true },
    orderBy: { createdAt: "desc" },
  });
  res.json({ requests });
});

dataRightsRouter.post("/data-requests", requireAuth, dataRequestRateLimit, async (req, res) => {
  const parsed = z.object({ reason: z.string().trim().max(1000).optional() }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const userId = req.user!.id;
  const pending = await prisma.dataRequest.findFirst({ where: { userId, status: "PENDING" }, select: { id: true } });
  if (pending) return res.status(409).json({ error: "You already have a pending erasure request." });
  const request = await prisma.dataRequest.create({
    data: { userId, type: "ERASURE", reason: parsed.data.reason || null },
    select: { id: true, type: true, status: true, reason: true, createdAt: true, resolvedAt: true },
  });
  await logAudit({ actorUserId: userId, action: "privacy.erasure_requested", entityType: "DataRequest", entityId: request.id });
  res.status(201).json({ request });
});

// Changed their mind while it waits. Only a pending request goes; the audit log keeps that it was asked and taken back.
dataRightsRouter.delete("/data-requests/pending", requireAuth, dataRequestRateLimit, async (req, res) => {
  const userId = req.user!.id;
  const { count } = await prisma.dataRequest.deleteMany({ where: { userId, status: "PENDING" } });
  if (count === 0) return res.status(409).json({ error: "This request is no longer waiting, so it can't be taken back." });
  await logAudit({ actorUserId: userId, action: "privacy.erasure_withdrawn", entityType: "User", entityId: userId });
  res.json({ withdrawn: true });
});

const adminListQuery = z.object({
  status: z.enum(["PENDING", "COMPLETED", "REJECTED"]).optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

// Erasure requests are legal requests: none may drop out of sight. The list used to return the newest 200 of every
// status, so a long-waiting pending request could be pushed off it by resolved ones. It now pages through all of
// them, shows the oldest pending request first (the one waiting longest), and says how many there are per status.
dataRequestsAdminRouter.get("/data-requests", requireAuth, requirePlatformAdmin, async (req, res) => {
  const parsed = adminListQuery.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { status, page, pageSize } = parsed.data;
  const where = status ? { status } : {};
  const [total, grouped] = await Promise.all([
    prisma.dataRequest.count({ where }),
    prisma.dataRequest.groupBy({ by: ["status"], _count: { _all: true } }),
  ]);
  const currentPage = Math.min(page, Math.max(1, Math.ceil(total / pageSize)));
  const requests = await prisma.dataRequest.findMany({
    where,
    include: { user: { select: { id: true, email: true, fullName: true, userType: true } } },
    orderBy: [{ createdAt: status === "PENDING" ? "asc" : "desc" }, { id: "asc" }],
    skip: (currentPage - 1) * pageSize,
    take: pageSize,
  });
  const counts = { PENDING: 0, COMPLETED: 0, REJECTED: 0 };
  for (const row of grouped) counts[row.status] = row._count._all;
  res.json({ requests, total, page: currentPage, pageSize, counts });
});

dataRequestsAdminRouter.post("/data-requests/:id/complete", requireAuth, requirePlatformAdmin, platformAdminMutationRateLimit, async (req, res) => {
  const request = await prisma.dataRequest.findUnique({ where: { id: req.params.id }, include: { user: true } });
  if (!request) return res.status(404).json({ error: "Request not found" });
  if (request.status !== "PENDING") return res.status(409).json({ error: "Request is already resolved" });
  if (request.user.platformRole) return res.status(400).json({ error: "Platform admin accounts cannot be erased here." });

  const userId = request.userId;
  const originalEmail = request.user.email;
  const photos = await prisma.expoRecordPhoto.findMany({ where: { stall: { userId } }, select: { fileRef: true } });
  await prisma.$transaction(async (tx) => {
    // The person's own notes and photos are nobody else's record: they go completely.
    await tx.expoRecordStall.deleteMany({ where: { userId } });
    await tx.stallOrder.updateMany({ where: { userId }, data: { customerName: "Erased" } });
    await tx.user.update({
      where: { id: userId },
      data: {
        email: `erased-${userId}@erased.invalid`,
        fullName: "Erased user",
        phone: null,
        passwordHash: `!erased:${randomBytes(16).toString("hex")}`,
        suspended: true,
        suspendedReason: "Account erased on the person's request",
        suspendedAt: new Date(),
      },
    });
    await tx.eventTicketReservation.updateMany({ where: { userId }, data: { attendeeName: "Erased", attendeeEmail: `erased-${userId}@erased.invalid`, attendeePhone: null } });
    // Event registrations (signed-in ones and guest ones made with this email), issued event
    // tickets and leads captured about the person all carry their identity. The rows stay for
    // the organizer's counts and the check-in history, but no longer name them. Registrations
    // are unique per event and email, so each gets its own placeholder address.
    const registrations = await tx.eventRegistration.findMany({
      where: { OR: [{ userId }, { email: { equals: originalEmail, mode: "insensitive" } }] },
      select: { id: true },
    });
    for (const registration of registrations) {
      await tx.eventRegistration.update({
        where: { id: registration.id },
        data: { fullName: "Erased", email: `erased-${registration.id}@erased.invalid`, phone: null, companyName: null, metadata: Prisma.DbNull },
      });
    }
    await tx.eventRegistrationNote.deleteMany({ where: { registrationId: { in: registrations.map((registration) => registration.id) } } });
    await tx.eventRegistrationReportSchedule.deleteMany({ where: { userId } });
    await tx.eventTicket.updateMany({ where: { userId }, data: { attendeeName: "Erased", attendeeEmail: `erased-${userId}@erased.invalid`, attendeePhone: null } });
    // What a seller typed at the counter may name the person or hold their UPI id. A plain payment number is kept with the payment.
    await tx.eventCounterSale.updateMany({ where: { order: { userId } }, data: { note: null } });
    await tx.eventCounterSale.updateMany({ where: { order: { userId }, reference: { contains: "@" } }, data: { reference: null } });
    await tx.eventLead.updateMany({ where: { visitorUserId: userId }, data: { visitorName: "Erased", visitorEmail: null, visitorPhone: null, companyName: null } });
    // Event feedback keeps its star rating (the organizer's average stays right) but loses the written comment.
    await tx.eventFeedback.updateMany({ where: { userId }, data: { comment: null } });
    await tx.newsletterSubscriber.deleteMany({ where: { email: originalEmail.toLowerCase() } });
    await tx.weeklyEventsSubscriber.deleteMany({ where: { email: originalEmail.toLowerCase() } });
    await revokeAllUserSessions(userId, tx);
    await tx.dataRequest.update({ where: { id: request.id }, data: { status: "COMPLETED", resolvedById: req.user!.id, resolvedAt: new Date() } });
  });
  await deleteRecordFiles(photos.map((photo) => photo.fileRef));
  await logAudit({ actorUserId: req.user!.id, action: "privacy.erasure_completed", entityType: "DataRequest", entityId: request.id, metadata: { userId } });
  // Confirm to the person at the address they used (it is no longer on the account). Best effort.
  const mail = await sendEmailToAddress({
    to: originalEmail,
    content: {
      title: "Your ExhibitTix account has been erased",
      body: "As you asked, we have erased your ExhibitTix account. Your name, email address and phone number are removed. Payment and tax records are kept as the law requires, without your identity. You can sign up again at any time.",
    },
  }).catch(() => ({ success: false }));
  res.json({ ok: true, emailed: mail.success, retained: "Payment, order and tax records are kept for legal retention but no longer name the person." });
});

dataRequestsAdminRouter.post("/data-requests/:id/reject", requireAuth, requirePlatformAdmin, platformAdminMutationRateLimit, async (req, res) => {
  const parsed = z.object({ note: z.string().trim().min(1).max(1000) }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: "A note explaining the rejection is required" });
  const request = await prisma.dataRequest.findUnique({ where: { id: req.params.id } });
  if (!request) return res.status(404).json({ error: "Request not found" });
  if (request.status !== "PENDING") return res.status(409).json({ error: "Request is already resolved" });
  await prisma.dataRequest.update({ where: { id: request.id }, data: { status: "REJECTED", adminNote: parsed.data.note, resolvedById: req.user!.id, resolvedAt: new Date() } });
  await logAudit({ actorUserId: req.user!.id, action: "privacy.erasure_rejected", entityType: "DataRequest", entityId: request.id });
  res.json({ ok: true });
});
