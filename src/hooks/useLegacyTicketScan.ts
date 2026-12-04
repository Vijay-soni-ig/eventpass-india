import { useCallback, useState } from "react";
import { toast } from "sonner";
import { ApiError } from "@/lib/apiClient";
import { isOfflineTicketCacheFresh, getOfflineCheckInCacheKey } from "@/lib/exhibitorOfflineScanner";
import { useOfflineSync, cacheData, getCachedItemWithTimestamp } from "@/hooks/exhibitor/use-offline-sync";
import { useLookupTicket, useCheckInTicket } from "@/hooks/exhibitor/useScanner";
import { useLookupTicketOrganizer, useCheckInTicketOrganizer } from "@/hooks/organizer/useOrganizerScanner";
import type { ScannerTicketBooking } from "@/types/exhibitor";

/**
 * Exhibition (legacy TicketBooking) QR check-in: online lookup + server
 * check-in, offline queue for recently synced tickets, and owner re-entry
 * override. Shared by the exhibitor scanner and the organizer's single
 * check-in page so both keep exactly the same rules. The server remains the
 * authority for duplicate rejection and the check-in audit trail.
 */
export interface CheckInResult {
  booking: ScannerTicketBooking;
  status: "success" | "duplicate" | "error" | "offline-queued";
  timestamp: Date;
  /** Why a known ticket was refused (unpaid, wrong exhibition, ...). */
  reason?: string;
}

interface OfflineTicketCacheEntry {
  id: string;
  exhibitionId: string;
  paymentStatus: ScannerTicketBooking["paymentStatus"];
  checkInStatus: boolean;
  attendeeName: string | null;
}

// Hash QR values before using them as local cache keys. Offline cache entries
// are only short-lived hints; the server remains authoritative after reconnect.
async function getOfflineTicketCacheKey(context: "organizer" | "exhibitor", code: string) {
  if (!globalThis.crypto?.subtle) {
    throw new Error("Secure offline ticket lookup is unavailable in this browser");
  }
  const bytes = new TextEncoder().encode(`${context}:${code}`);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  const hash = Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("");
  return `offline_ticket_${context}_${hash}`;
}


export function useLegacyTicketScan(context: "organizer" | "exhibitor", onResult: (result: CheckInResult) => void) {
  const lookupTicketExhibitor = useLookupTicket();
  const checkInTicketExhibitor = useCheckInTicket();
  const lookupTicketOrganizer = useLookupTicketOrganizer();
  const checkInTicketOrganizer = useCheckInTicketOrganizer();
  const lookupBooking = context === "organizer" ? lookupTicketOrganizer : lookupTicketExhibitor;
  const checkInBooking = context === "organizer" ? checkInTicketOrganizer : checkInTicketExhibitor;
  const { isOnline, addToQueue } = useOfflineSync();
  const [isProcessing, setIsProcessing] = useState(false);
  const [overridingId, setOverridingId] = useState<string | null>(null);
  const recordResult = onResult;

  const processCheckIn = useCallback(
    async (code: string, selectedExhibition: string) => {
      if (isProcessing) return;
      setIsProcessing(true);

      const queueOfflineCheckIn = (booking: ScannerTicketBooking) => {
        if (booking.paymentStatus !== "paid") {
          recordResult({ booking, status: "error", timestamp: new Date(), reason: "This ticket is not marked as paid in the last server sync." });
          toast.error("Cannot check in", { description: "This ticket is not marked as paid in the last server sync." });
          return;
        }

        const checkedInKey = getOfflineCheckInCacheKey(context, booking.id);
        const cachedCheckIn = getCachedItemWithTimestamp<boolean>(checkedInKey);
        const recentLocalCheckIn =
          cachedCheckIn && isOfflineTicketCacheFresh(cachedCheckIn.timestamp);
        if (booking.checkInStatus || recentLocalCheckIn) {
          recordResult({ booking, status: "duplicate", timestamp: new Date() });
          toast.error("Already scanned", { description: "This ticket is already checked in or queued on this device." });
          return;
        }

        cacheData(checkedInKey, true);
        addToQueue("checkin", { bookingId: booking.id, context, cacheKey: checkedInKey });
        recordResult({ booking, status: "offline-queued", timestamp: new Date() });
        toast.warning("Check-in queued — pending server verification", {
          description: "The scan is saved locally. The ticket is not checked in until the server confirms it after reconnection.",
        });
      };

      try {
        // Offline scans must match a recently synchronized ticket. Unknown QR
        // codes are never accepted while disconnected.
        if (!navigator.onLine || !isOnline) {
          const cacheKey = await getOfflineTicketCacheKey(context, code);
          const cached = getCachedItemWithTimestamp<OfflineTicketCacheEntry>(cacheKey);
          if (!cached || !isOfflineTicketCacheFresh(cached.timestamp)) {
            throw new Error("This ticket has not been synchronized on this device recently. Reconnect before checking it in.");
          }
          const cachedBooking: ScannerTicketBooking = {
            id: cached.data.id,
            exhibitionId: cached.data.exhibitionId,
            attendeeName: cached.data.attendeeName,
            attendeeEmail: null,
            paymentStatus: cached.data.paymentStatus,
            checkInStatus: cached.data.checkInStatus,
            checkInTime: null,
            ticketType: null,
            checkIns: [],
          };
          if (selectedExhibition && cachedBooking.exhibitionId !== selectedExhibition) {
            recordResult({ booking: cachedBooking, status: "error", timestamp: new Date(), reason: "This ticket belongs to a different exhibition than the one selected." });
            toast.error("Wrong exhibition", { description: "This ticket belongs to a different exhibition than the one selected." });
            return;
          }
          queueOfflineCheckIn(cachedBooking);
          return;
        }

        // Refresh the local ticket cache during a successful online lookup.
        const booking = await lookupBooking.mutateAsync(code);
        if (selectedExhibition && booking.exhibitionId !== selectedExhibition) {
          recordResult({ booking, status: "error", timestamp: new Date(), reason: "This ticket belongs to a different exhibition than the one selected." });
          toast.error("Wrong exhibition", { description: "This ticket belongs to a different exhibition than the one selected." });
          return;
        }
        const cacheKey = await getOfflineTicketCacheKey(context, code);
        cacheData<OfflineTicketCacheEntry>(cacheKey, {
          id: booking.id,
          exhibitionId: booking.exhibitionId,
          paymentStatus: booking.paymentStatus,
          checkInStatus: booking.checkInStatus,
          attendeeName: booking.attendeeName,
        });

        // The connection may have dropped while the lookup was in flight.
        if (!navigator.onLine) {
          queueOfflineCheckIn(booking);
          return;
        }

        try {
          const { booking: updated } = await checkInBooking.mutateAsync({ bookingId: booking.id });
          cacheData(getOfflineCheckInCacheKey(context, updated.id), true);
          recordResult({ booking: updated, status: "success", timestamp: new Date() });
          toast.success(`${updated.attendeeName ?? "Attendee"} checked in successfully!`);
        } catch (err) {
          if (err instanceof ApiError && err.status === 409) {
            cacheData(getOfflineCheckInCacheKey(context, booking.id), true);
            recordResult({ booking, status: "duplicate", timestamp: new Date() });
            const lastCheckIn = booking.checkIns?.[0];
            toast.error("Already checked in", {
              description: lastCheckIn
                ? `Scanned ${new Date(lastCheckIn.scannedAt).toLocaleTimeString()}${lastCheckIn.scannedByUser?.fullName ? ` by ${lastCheckIn.scannedByUser.fullName}` : ""}`
                : `${booking.attendeeName ?? "Attendee"} was previously checked in`,
            });
          } else if (err instanceof ApiError && err.status === 400) {
            recordResult({ booking, status: "error", timestamp: new Date(), reason: err.message });
            toast.error("Cannot check in", { description: err.message });
          } else if (!navigator.onLine) {
            // The server may have committed the check-in before the network
            // dropped. Queue it for idempotent reconciliation; a later 409 is
            // treated as already recorded by the sync processor.
            queueOfflineCheckIn(booking);
          } else {
            throw err;
          }
        }
      } catch (err) {
        const fallback: ScannerTicketBooking = {
          id: "unknown",
          exhibitionId: "",
          attendeeName: "Unknown code",
          attendeeEmail: null,
          paymentStatus: "pending",
          checkInStatus: false,
          checkInTime: null,
          ticketType: null,
          checkIns: [],
        };
        recordResult({ booking: fallback, status: "error", timestamp: new Date() });
        toast.error("Ticket could not be verified", {
          description: err instanceof Error ? err.message : "This code could not be verified",
        });
      } finally {
        setIsProcessing(false);
      }
    },
    [isProcessing, lookupBooking, isOnline, addToQueue, checkInBooking, context, recordResult]
  );

  const handleForceReentry = async (booking: ScannerTicketBooking) => {
    setOverridingId(booking.id);
    try {
      const { booking: updated } = await checkInBooking.mutateAsync({ bookingId: booking.id, force: true });
      cacheData(getOfflineCheckInCacheKey(context, updated.id), true);
      recordResult({ booking: updated, status: "success", timestamp: new Date() });
      toast.success(`Re-entry authorized for ${updated.attendeeName ?? "attendee"}`, {
        description: "This override is recorded in the check-in audit trail.",
      });
    } catch (err) {
      toast.error("Could not authorize re-entry", { description: err instanceof Error ? err.message : undefined });
    } finally {
      setOverridingId(null);
    }
  };

  return { processCheckIn, handleForceReentry, isProcessing, overridingId };
}
