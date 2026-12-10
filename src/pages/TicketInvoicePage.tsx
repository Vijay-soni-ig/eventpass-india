import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { api, ApiError } from "@/lib/apiClient";
import { InvoiceDocument, type InvoiceDocumentData } from "@/components/invoice/InvoiceDocument";

type TicketInvoice = InvoiceDocumentData & {
  event: { name: string; venue: string | null; city: string | null; startDate: string | null; endDate: string | null };
};

/** Printable invoice for one of my paid ticket orders. */
export default function TicketInvoicePage() {
  const { orderId } = useParams<{ orderId: string }>();
  const query = useQuery({
    queryKey: ["ticket-order-invoice", orderId],
    queryFn: () => api.get<{ invoice: TicketInvoice }>(`/api/event-ticket-orders/${orderId}/invoice`).then((r) => r.invoice),
    enabled: Boolean(orderId),
    retry: false,
  });

  if (query.isLoading) return <div className="p-6"><LoadingState label="Preparing your invoice..." /></div>;
  if (query.isError || !query.data) {
    const status = query.error instanceof ApiError ? query.error.status : 0;
    return (
      <div className="mx-auto max-w-lg p-6">
        <ErrorState
          title={status === 409 ? "No invoice for this order" : status === 404 ? "Invoice unavailable" : "Couldn't load the invoice"}
          description={query.error instanceof ApiError && (status === 409 || status === 404) ? (status === 404 ? "This order does not exist or is not yours." : query.error.message) : "Please try again."}
          onRetry={status === 409 || status === 404 ? undefined : () => void query.refetch()}
        />
        <div className="mt-4 text-center"><Button asChild variant="outline"><Link to="/my-tickets">Back to my tickets</Link></Button></div>
      </div>
    );
  }

  const invoice = query.data;
  const tickets = invoice.lines.reduce((sum, line) => sum + (line.description === "Price adjustment" ? 0 : line.quantity), 0);
  return (
    <InvoiceDocument
      invoice={invoice}
      subtitle={`${tickets} ticket${tickets === 1 ? "" : "s"} — ${invoice.event.name}`}
      place={invoice.event}
      backTo="/my-tickets"
    />
  );
}
