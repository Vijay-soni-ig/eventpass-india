import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { api } from "@/lib/apiClient";

interface Row {
  canManage: boolean;
  account: { status: "connected" | "disconnected" } | null;
  direct: { enabled: boolean } | null;
}

/**
 * Paid tickets can only be bought once the organizer has a way to be paid: a connected Razorpay account or direct UPI.
 * Without either, buyers reach checkout and are refused, so say so here, while the organizer is setting up tickets.
 * Shown only to people who can manage payments, and only when no payment route is set up. Same request as the
 * Settings payment cards, so it adds no extra call.
 */
export function GetPaidNotice({ show }: { show: boolean }) {
  const query = useQuery({
    queryKey: ["organizer-payment-account"],
    queryFn: () => api.get<{ organizers: Row[] }>("/api/organizer/payment-account").then((r) => r.organizers),
    retry: false,
    enabled: show,
  });
  const rows = query.data ?? [];
  const missing = show && rows.length > 0 && rows.every((r) => r.canManage && r.account?.status !== "connected" && !r.direct?.enabled);
  if (!missing) return null;
  return (
    <div role="status" className="flex gap-3 rounded-lg border border-warning/40 bg-warning/10 p-4 text-sm">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning-ink" aria-hidden="true" />
      <p>
        You have paid tickets, but no way to be paid yet, so buyers can't complete checkout.{" "}
        <Link to="/organizer/settings?tab=payments" className="font-medium text-primary underline-offset-2 hover:underline">Connect Razorpay or turn on direct UPI in Settings</Link>.
      </p>
    </div>
  );
}
