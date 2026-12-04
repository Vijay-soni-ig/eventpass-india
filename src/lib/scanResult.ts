export type ScanStatus = "success" | "duplicate" | "error" | "offline-queued";

/**
 * Heading for the last scan. "Ticket Not Found" is only for a code that matched
 * no ticket; a known ticket that was refused (unpaid, wrong exhibition) says
 * so, with the reason shown underneath.
 */
export function scanResultTitle(status: ScanStatus, bookingId: string): string {
  if (status === "success") return "Check-in Successful";
  if (status === "offline-queued") return "Queued — Pending Verification";
  if (status === "duplicate") return "Already Checked In";
  return bookingId === "unknown" ? "Ticket Not Found" : "Cannot Check In";
}
