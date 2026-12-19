import { Navigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { LoadingState } from "@/components/ui/loading-state";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { api } from "@/lib/apiClient";

/**
 * An old exhibition ticket link (/my-tickets/<booking id>), from an email or a bookmark. The booking is an Event
 * ticket order now, so this opens its ticket, or My tickets when there is none to open (unpaid, or not the
 * signed-in person's).
 */
export default function TicketDetail() {
  const { ticketId } = useParams();
  const { data, isLoading } = useQuery({
    queryKey: ["event-tickets", "from-booking", ticketId],
    queryFn: () => api.get<{ orderId: string; ticketId: string | null }>(`/api/event-tickets/from-booking/${encodeURIComponent(ticketId ?? "")}`),
    enabled: !!ticketId,
    retry: false,
  });

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background">
        <Header />
        <main>
          <div className="container mx-auto py-8">
            <LoadingState label="Opening your ticket..." centered />
          </div>
        </main>
        <Footer />
      </div>
    );
  }
  return <Navigate to={data?.ticketId ? `/my-tickets/event/${data.ticketId}` : "/my-tickets"} replace />;
}
