import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { escapeCsvCell, formatIstDateTime } from "./csv";

export const MAX_EXPORT_ROWS = 10000;

const HEADER = ["Name", "Email", "Phone", "Company", "Status", "Source", "Registered At (IST)", "Confirmed At (IST)", "Cancelled At (IST)", "Cancellation Reason", "Organizer Note"];
const UTF8_BOM = String.fromCharCode(0xfeff);

/** Registrations matching `where` as an Excel-friendly UTF-8 CSV (BOM, formula-injection-safe cells). */
export async function buildRegistrationsCsv(where: Prisma.EventRegistrationWhereInput): Promise<{ csv: string; count: number }> {
  const registrations = await prisma.eventRegistration.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: MAX_EXPORT_ROWS,
    select: {
      fullName: true, email: true, phone: true, companyName: true, status: true, source: true,
      registeredAt: true, confirmedAt: true, cancelledAt: true, cancellationReason: true,
      organizerNote: { select: { note: true } },
    },
  });
  const rows = registrations.map((r) => [
    r.fullName, r.email, r.phone ?? "", r.companyName ?? "", r.status, r.source,
    formatIstDateTime(r.registeredAt), formatIstDateTime(r.confirmedAt), formatIstDateTime(r.cancelledAt), r.cancellationReason ?? "", r.organizerNote?.note ?? "",
  ].map(escapeCsvCell).join(","));
  return { csv: UTF8_BOM + [HEADER.map(escapeCsvCell).join(","), ...rows].join("\n"), count: registrations.length };
}
