import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { confirmedBusinessWhere } from "../lib/expoPass";
import { deleteRecordFiles, MAX_PHOTOS_PER_EVENT, MAX_PHOTOS_PER_STALL, readRecord, recordEvent, removeFromRecord } from "../lib/expoRecord";
import { prisma } from "../lib/prisma";
import { getStoredObject, privateStoredFileReference } from "../lib/storage";
import { requireAuth } from "../middleware/auth";
import { expoRecordPhotoRateLimit, expoRecordRateLimit } from "../middleware/rateLimit";
import { handleUpload, uploadExpoRecordPhoto } from "../middleware/upload";

/** A visitor's own record of an expo. Every query here is limited to the signed-in person. */
const router = Router();
router.use(requireAuth);

const NO_RECORD = { error: "You need a ticket for this event to keep a record of it." };

/** Photos of the visitor's own record, never through a public address. */
router.get("/photos/:photoId", expoRecordPhotoRateLimit, async (req, res) => {
  const photo = await prisma.expoRecordPhoto.findFirst({ where: { id: req.params.photoId, stall: { userId: req.user!.id } }, select: { fileRef: true } });
  if (!photo) return res.status(404).json({ error: "Photo not found." });
  const file = await getStoredObject(photo.fileRef).catch(() => null);
  if (!file) return res.status(404).json({ error: "Photo not found." });
  res.setHeader("Cache-Control", "private, max-age=3600");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.type(file.contentType ?? "application/octet-stream");
  return res.send(file.body);
});

router.delete("/photos/:photoId", expoRecordRateLimit, async (req, res) => {
  const photo = await prisma.expoRecordPhoto.findFirst({ where: { id: req.params.photoId, stall: { userId: req.user!.id } }, select: { id: true, fileRef: true } });
  if (!photo) return res.status(404).json({ error: "Photo not found." });
  await prisma.expoRecordPhoto.deleteMany({ where: { id: photo.id } });
  await deleteRecordFiles([photo.fileRef]);
  return res.status(204).end();
});

router.get("/:eventId", async (req, res) => {
  const event = await recordEvent(req.params.eventId, req.user!);
  if (!event) return res.status(404).json(NO_RECORD);
  res.setHeader("Cache-Control", "private, no-store");
  return res.json({ event, ...(await readRecord(event.id, req.user!.id)), maxPhotos: MAX_PHOTOS_PER_STALL });
});

router.delete("/:eventId", expoRecordRateLimit, async (req, res) => {
  const event = await recordEvent(req.params.eventId, req.user!);
  if (!event) return res.status(404).json(NO_RECORD);
  const { stalls } = await readRecord(event.id, req.user!.id);
  await removeFromRecord(event.id, req.user!.id, stalls.map((stall) => stall.businessId));
  return res.status(204).end();
});

/** The stall, when it is one of the event's or already in this record. */
async function stallOfEvent(req: Request) {
  const { eventId, businessId } = req.params;
  if (!(await recordEvent(eventId, req.user!))) return false;
  const known = await prisma.exhibitorBusiness.count({ where: { id: businessId, OR: [confirmedBusinessWhere(eventId), { expoRecords: { some: { eventId, userId: req.user!.id } } }] } });
  return known > 0;
}
const NO_STALL = { error: "This stall isn't at the event any more." };

/** Adds the stall, or brings it back, and saves the note. */
router.put("/:eventId/stalls/:businessId", expoRecordRateLimit, async (req, res) => {
  const parsed = z.object({ note: z.string().trim().max(1000, "Keep the note under 1,000 letters").optional() }).strict().safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Check what you typed" });
  if (!(await stallOfEvent(req))) return res.status(404).json(NO_STALL);
  const key = { userId: req.user!.id, eventId: req.params.eventId, exhibitorBusinessId: req.params.businessId };
  const note = parsed.data.note === undefined ? {} : { note: parsed.data.note || null };
  await prisma.expoRecordStall.upsert({ where: { userId_eventId_exhibitorBusinessId: key }, create: { ...key, ...note }, update: { ...note, removedAt: null } });
  return res.json({ ok: true });
});

router.delete("/:eventId/stalls/:businessId", expoRecordRateLimit, async (req, res) => {
  if (!(await stallOfEvent(req))) return res.status(404).json(NO_STALL);
  await removeFromRecord(req.params.eventId, req.user!.id, [req.params.businessId]);
  return res.status(204).end();
});

/** Asked before the picture is even received. */
async function mayAddPhoto(req: Request, res: Response, next: NextFunction) {
  try {
    return (await stallOfEvent(req)) ? next() : res.status(404).json(NO_STALL);
  } catch (error) { return next(error); }
}

router.post("/:eventId/stalls/:businessId/photos", expoRecordRateLimit, mayAddPhoto, handleUpload(uploadExpoRecordPhoto, "photo"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Choose a photo first." });
  const fileRef = privateStoredFileReference("expo-record-photos", req.file.filename);
  const { eventId, businessId } = req.params;
  const userId = req.user!.id;
  const key = { userId, eventId, exhibitorBusinessId: businessId };
  try {
    const full = await prisma.$transaction(async (tx) => {
      // The person's row is the queue: several photos sent at once can't pass the limit.
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${userId} FOR UPDATE`;
      const stall = await tx.expoRecordStall.upsert({ where: { userId_eventId_exhibitorBusinessId: key }, create: key, update: { removedAt: null } });
      const [here, all] = await Promise.all([tx.expoRecordPhoto.count({ where: { stallId: stall.id } }), tx.expoRecordPhoto.count({ where: { stall: { userId, eventId } } })]);
      if (here >= MAX_PHOTOS_PER_STALL) return `You can keep ${MAX_PHOTOS_PER_STALL} photos per stall. Delete one first.`;
      if (all >= MAX_PHOTOS_PER_EVENT) return `You can keep ${MAX_PHOTOS_PER_EVENT} photos per event. Delete one first.`;
      await tx.expoRecordPhoto.create({ data: { stallId: stall.id, fileRef } });
      return null;
    });
    if (!full) return res.status(201).json({ ok: true });
    await deleteRecordFiles([fileRef]);
    return res.status(409).json({ error: full });
  } catch (error) {
    await deleteRecordFiles([fileRef]);
    throw error;
  }
});

export default router;
