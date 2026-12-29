import multer from "multer";
import path from "path";
import fs from "fs";
import os from "os";
import crypto from "crypto";
import type { Request, Response, NextFunction, RequestHandler } from "express";
import { deleteStoredFile, isS3Storage, privateStoredFileReference, putStoredFile, storedFileReference } from "../lib/storage";
import { MalwareDetectedError, scanUpload } from "../lib/malwareScanner";

const IMAGE_MIME_EXTENSIONS: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};

const DOCUMENT_MIME_EXTENSIONS: Record<string, string> = {
  ...IMAGE_MIME_EXTENSIONS,
  "application/pdf": ".pdf",
};

function makeUploader(subfolder: string, allowedMimeExtensions: Record<string, string>, maxFileSize = 5 * 1024 * 1024) {
  const dir = isS3Storage()
    ? path.join(os.tmpdir(), "exhibittix-uploads", subfolder)
    : path.join(__dirname, "..", "..", "uploads", subfolder);
  fs.mkdirSync(dir, { recursive: true });

  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, dir),
    filename: (_req, file, cb) => {
      const ext = allowedMimeExtensions[file.mimetype];
      cb(null, `${crypto.randomUUID()}${ext}`);
    },
  });

  return multer({
    storage,
    limits: {
      fileSize: maxFileSize,
      files: 1,
      fields: 20,
      parts: 21,
      fieldNameSize: 100,
      fieldSize: 64 * 1024,
    },
    fileFilter: (_req, file, cb) => {
      if (!allowedMimeExtensions[file.mimetype]) {
        cb(new Error("Unsupported file type"));
        return;
      }
      cb(null, true);
    },
  });
}

export const uploadLogo = makeUploader("business-logos", IMAGE_MIME_EXTENSIONS, 2 * 1024 * 1024);
export const uploadBrochure = makeUploader("exhibitor-brochures", { "application/pdf": ".pdf" });
export const uploadExpoRecordPhoto = makeUploader("expo-record-photos", IMAGE_MIME_EXTENSIONS);
export const uploadCover = makeUploader("exhibition-covers", IMAGE_MIME_EXTENSIONS);
export const uploadEventCover = makeUploader("event-covers", IMAGE_MIME_EXTENSIONS);
export const uploadFloorPlan = makeUploader("floor-plans", IMAGE_MIME_EXTENSIONS);
export const uploadSeatingPlan = makeUploader("seating-plans", IMAGE_MIME_EXTENSIONS);
export const uploadSeatPhoto = makeUploader("seat-photos", IMAGE_MIME_EXTENSIONS);
export const uploadDocument = makeUploader("exhibitor-documents", DOCUMENT_MIME_EXTENSIONS);
export const uploadParticipantDocument = makeUploader("participant-documents", DOCUMENT_MIME_EXTENSIONS);
export const uploadOrganizerLogo = makeUploader("organizer-logos", IMAGE_MIME_EXTENSIONS);
export const uploadOrganizerCover = makeUploader("organizer-covers", IMAGE_MIME_EXTENSIONS);
export const uploadCityImage = makeUploader("city-images", IMAGE_MIME_EXTENSIONS);
export const uploadGalleryImage = makeUploader("organizer-gallery", IMAGE_MIME_EXTENSIONS);
export const uploadHomepageBanner = makeUploader("homepage-banners", IMAGE_MIME_EXTENSIONS);
export const uploadExhibitionMedia = makeUploader("exhibition-media", IMAGE_MIME_EXTENSIONS);
export const uploadParticipantMediaPublic = makeUploader("participant-media-public", IMAGE_MIME_EXTENSIONS);
export const uploadParticipantMediaPrivate = makeUploader("participant-media-private", IMAGE_MIME_EXTENSIONS);

export function fileUrl(req: { protocol: string; get(name: string): string | undefined }, subfolder: string, filename: string) {
  return storedFileReference(req, subfolder, filename);
}

function hasBytes(buffer: Buffer, offset: number, bytes: number[]) {
  return bytes.every((byte, index) => buffer[offset + index] === byte);
}

function matchesDeclaredMime(buffer: Buffer, mimeType: string): boolean {
  if (mimeType === "image/jpeg") return hasBytes(buffer, 0, [0xff, 0xd8, 0xff]);
  if (mimeType === "image/png") return hasBytes(buffer, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (mimeType === "image/webp") {
    return hasBytes(buffer, 0, [0x52, 0x49, 0x46, 0x46]) && hasBytes(buffer, 8, [0x57, 0x45, 0x42, 0x50]);
  }
  if (mimeType === "application/pdf") return buffer.subarray(0, 5).toString("ascii") === "%PDF-";
  return false;
}

/**
 * Wraps multer so rejected uploads resolve to a clean 4xx response and the
 * file's declared MIME type is also checked against its actual magic bytes.
 * In S3 mode, validated bytes are persisted to object storage before the
 * request proceeds, while the local development mode keeps the existing
 * filesystem behavior.
 */
export function handleUpload(uploader: multer.Multer, fieldName: string): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    uploader.single(fieldName)(req, res, async (err: unknown) => {
      if (err) {
        if (err instanceof multer.MulterError) {
          const message = err.code === "LIMIT_FILE_SIZE"
            ? `File is too large (max ${fieldName === "logo" ? "2MB" : "5MB"})`
            : "Upload rejected";
          return res.status(400).json({ error: message });
        }
        // Do not expose filesystem, storage-provider, or internal middleware errors to clients.
        // Preserve only the deliberate, user-safe validation message from fileFilter.
        const message = err instanceof Error && err.message === "Unsupported file type"
          ? err.message
          : "Upload rejected";
        return res.status(400).json({ error: message });
      }

      if (!req.file) return next();

      let uploadedObjectReference: string | null = null;
      try {
        const filePath = req.file.path;
        const buffer = await fs.promises.readFile(filePath);
        if (!matchesDeclaredMime(buffer, req.file.mimetype)) {
          await fs.promises.rm(filePath, { force: true });
          return res.status(400).json({ error: "File content does not match the declared type" });
        }

        await scanUpload(buffer);

        if (isS3Storage()) {
          const subfolder = req.file.destination === filePath
            ? ""
            : path.basename(path.dirname(filePath));
          if (!subfolder) throw new Error("Unable to determine storage subfolder");
          // Keep the exact private reference so a later local-temp cleanup failure
          // can compensate for an object that was already persisted remotely.
          uploadedObjectReference = privateStoredFileReference(subfolder, req.file.filename);
          await putStoredFile(subfolder, req.file.filename, buffer, req.file.mimetype);
          await fs.promises.rm(filePath, { force: true });
        }

        return next();
      } catch (error) {
        const cleanupErrors: unknown[] = [];
        if (uploadedObjectReference) {
          try {
            await deleteStoredFile(uploadedObjectReference);
          } catch (cleanupError) {
            cleanupErrors.push(cleanupError);
          }
        }
        try {
          await fs.promises.rm(req.file.path, { force: true });
        } catch (cleanupError) {
          cleanupErrors.push(cleanupError);
        }
        const failure = cleanupErrors.length
          ? new AggregateError([error, ...cleanupErrors], "Upload persistence and cleanup failed")
          : error;
        if (error instanceof MalwareDetectedError) {
          console.warn("Upload rejected: malware detected");
          if (cleanupErrors.length) console.error("Upload cleanup failed:", failure);
          return res.status(422).json({ error: "File was rejected by malware scanning" });
        }
        console.error("Upload persistence failed:", failure);
        return res.status(503).json({ error: "Upload could not be persisted" });
      }
    });
  };
}
