import { api } from "@/lib/apiClient";
import { inApp } from "@/lib/nativeApp";

export type BadgeFilter = "all" | "no" | "yes";
export type BadgeLayout = "label" | "sheet";

export const AUTO_BADGE_KEY = "etx-checkin-auto-badge";

/** The address of the name-badge PDF for one ticket, or for a batch of an event's tickets. */
export function badgePdfPath(eventId: string, options: { ticketId?: string; checkedIn?: BadgeFilter; layout?: BadgeLayout } = {}) {
  const params = new URLSearchParams({ eventId });
  if (options.ticketId) params.set("ticketId", options.ticketId);
  if (options.checkedIn && options.checkedIn !== "all") params.set("checkedIn", options.checkedIn);
  if (options.layout) params.set("layout", options.layout);
  return `/api/event-ticket-check-ins/badges.pdf?${params.toString()}`;
}

export async function printBadgePdf(path: string) {
  printPdf(await api.download(path));
}

/**
 * Opens the browser's print dialog for a PDF, from a hidden frame so the scanner stays on screen. Where a browser won't
 * print a PDF from a frame (some phones), the PDF opens in a new tab instead.
 */
export function printPdf(blob: Blob) {
  const url = URL.createObjectURL(blob);
  if (inApp) {
    // The phone's share sheet, which has Print in it.
    window.open(url, "_blank");
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return;
  }
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
  const cleanUp = () => {
    frame.remove();
    URL.revokeObjectURL(url);
  };
  frame.onload = () => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
      // The print dialog blocks on most browsers; keep the frame a while for those where it doesn't.
      window.setTimeout(cleanUp, 60_000);
    } catch {
      cleanUp();
      window.open(URL.createObjectURL(blob), "_blank", "noopener");
    }
  };
  frame.src = url;
  document.body.appendChild(frame);
}

/** Saves the PDF instead of printing it, for printing later or on another computer. */
export async function downloadBadgePdf(path: string, fileName: string) {
  const blob = await api.download(path);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function readAutoBadge(): boolean {
  try { return localStorage.getItem(AUTO_BADGE_KEY) === "1"; } catch { return false; }
}

export function saveAutoBadge(on: boolean) {
  try { localStorage.setItem(AUTO_BADGE_KEY, on ? "1" : "0"); } catch { /* storage unavailable */ }
}
