import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { api, ApiError } from "@/lib/apiClient";
import { InvoiceDocument, type InvoiceDocumentData } from "@/components/invoice/InvoiceDocument";

type PlanInvoice = InvoiceDocumentData & { plan: { name: string; periodStart: string | null; periodEnd: string | null } };

const day = (value: string | null) => (value ? new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : null);

/** Printable invoice for one plan I bought from ExhibitTix. */
export default function PlanInvoicePage() {
  const { organizerId, purchaseId } = useParams<{ organizerId: string; purchaseId: string }>();
  const query = useQuery({
    queryKey: ["plan-invoice", organizerId, purchaseId],
    queryFn: () => api.get<{ invoice: PlanInvoice }>(`/api/organizer/subscription/${organizerId}/purchases/${purchaseId}/invoice`).then((r) => r.invoice),
    enabled: Boolean(organizerId && purchaseId),
    retry: false,
  });
  const back = "/organizer/plan";

  if (query.isLoading) return <div className="p-6"><LoadingState label="Preparing your invoice..." /></div>;
  if (query.isError || !query.data) {
    const status = query.error instanceof ApiError ? query.error.status : 0;
    const known = status === 403 || status === 404 || status === 409;
    return (
      <div className="mx-auto max-w-lg p-6">
        <ErrorState
          title={status === 409 ? "No invoice yet" : known ? "Invoice unavailable" : "Couldn't load the invoice"}
          description={known && query.error instanceof ApiError ? query.error.message : "Please try again."}
          onRetry={known ? undefined : () => void query.refetch()}
        />
        <div className="mt-4 text-center"><Button asChild variant="outline"><Link to={back}>Back to billing</Link></Button></div>
      </div>
    );
  }

  const invoice = query.data;
  const from = day(invoice.plan.periodStart);
  const to = day(invoice.plan.periodEnd);
  return <InvoiceDocument invoice={invoice} subtitle={`${invoice.plan.name} plan${from && to ? `, ${from} to ${to}` : ""}`} backTo={back} />;
}
