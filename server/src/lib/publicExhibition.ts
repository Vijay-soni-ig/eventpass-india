import { prisma } from "./prisma";

/**
 * Whether anyone may see this exhibition publicly: its event is published (or finished), public and not archived;
 * an exhibition with no event of its own must be live (or finished) and public. Drafts, private and unknown ids all
 * read as not there, so callers answer 404 the same way for each.
 */
export async function publicExhibitionExists(exhibitionId: string): Promise<boolean> {
  const event = await prisma.event.findFirst({
    where: { exhibition: { id: exhibitionId } },
    select: { status: true, visibility: true, archivedAt: true },
  });
  if (event) {
    return (event.status === "PUBLISHED" || event.status === "COMPLETED") && event.visibility === "public" && event.archivedAt === null;
  }
  const exhibition = await prisma.exhibition.findFirst({
    where: { id: exhibitionId, status: { in: ["live", "completed"] }, visibility: "public" },
    select: { id: true },
  });
  return Boolean(exhibition);
}
