import path from "path";
import { prisma } from "./prisma";
import { deleteStoredFile, privateStoredFileReference } from "./storage";

export const SEATING_PLANS = "seating-plans";
export const SEAT_PHOTOS = "seat-photos";

async function deleteFile(folder: string, url: string) {
  // The database already says the picture is gone; a file left behind must not turn that into an error.
  await deleteStoredFile(privateStoredFileReference(folder, path.posix.basename(url)))
    .catch((error) => console.error(`A file in ${folder} could not be deleted:`, error));
}

/** Removes a seating plan's file unless another event or a saved hall still shows the same picture. */
export async function deleteUnusedSeatingPlan(url: string) {
  const uses = await Promise.all([prisma.eventSeatLayout.count({ where: { planUrl: url } }), prisma.savedHall.count({ where: { planUrl: url } })]);
  if (uses.every((count) => count === 0)) await deleteFile(SEATING_PLANS, url);
}

/** Removes a seat photo's file unless another event or a saved hall still shows it. */
export async function deleteUnusedSeatPhoto(url: string) {
  const shows = { photos: { array_contains: [{ url }] } };
  const uses = await Promise.all([prisma.eventSeatLayout.count({ where: shows }), prisma.savedHall.count({ where: shows })]);
  if (uses.every((count) => count === 0)) await deleteFile(SEAT_PHOTOS, url);
}
