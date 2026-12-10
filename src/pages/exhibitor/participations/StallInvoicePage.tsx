import { Link, useParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { ApiError } from "@/lib/apiClient";
import { useParticipationInvoice } from "@/hooks/exhibitor/useBookingDocuments";
import { InvoiceDocument } from "@/components/invoice/InvoiceDocument";

/**
 * Printable invoice for a paid stall booking. It renders outside the dashboard chrome so the
 * browser's "Save as PDF" captures just the document (with the ₹ symbol rendered correctly).
 */
export default function StallInvoicePage() {
  const { id } = useParams<{ id: string }>();
  const query = useParticipationInvoice(id);

  if (query.isLoading) return <div className="p-6"><LoadingState label="Preparing your invoice..." /></div>;
  if (query.isError) {
    const status = query.error instanceof ApiError ? query.error.status : 0;
    return (
      <div className="mx-auto max-w-lg p-6">
        <ErrorState
          title={status === 409 ? "No invoice yet" : status === 403 || status === 404 ? "Invoice unavailable" : "Couldn't load the invoice"}
          description={status === 409 ? "An invoice is available once your stall payment is confirmed." : status === 403 ? "Invoices are available to business owners and admins." : status === 404 ? "This booking does not exist or is not part of your business." : "Please try again."}
          onRetry={status === 409 || status === 403 || status === 404 ? undefined : () => void query.refetch()}
        />
        <div className="mt-4 text-center"><Button asChild variant="outline"><Link to="/exhibitor-dashboard/participations">Back to my bookings</Link></Button></div>
      </div>
    );
  }

  const invoice = query.data!;
  return (
    <InvoiceDocument
      invoice={invoice}
      subtitle={`Stall booking — ${invoice.exhibition.name}`}
      place={invoice.exhibition}
      backTo={`/exhibitor-dashboard/participations/${id}/confirmed`}
    />
  );
}
