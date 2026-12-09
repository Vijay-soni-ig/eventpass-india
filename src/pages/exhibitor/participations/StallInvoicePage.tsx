import { Link, useParams } from "react-router-dom";
import { PageHeader } from "@/components/ui/page-header";
import { ArrowLeft, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { ApiError } from "@/lib/apiClient";
import { useParticipationInvoice, type InvoiceParty } from "@/hooks/exhibitor/useBookingDocuments";
import { formatPlace } from "@/lib/place";

const money = (value: number) => `₹${value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (value: string | null) => (value ? new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—");

function Party({ title, party }: { title: string; party: InvoiceParty }) {
  return (
    <div className="space-y-0.5 text-sm">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</p>
      <p className="font-medium">{party.name}</p>
      {party.address && <p className="whitespace-pre-line text-muted-foreground">{party.address}</p>}
      {party.gstin && <p className="text-muted-foreground">GSTIN: <span className="font-mono">{party.gstin}</span></p>}
      {party.pan && <p className="text-muted-foreground">PAN: <span className="font-mono">{party.pan}</span></p>}
    </div>
  );
}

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
    <div className="min-h-screen bg-muted/30 p-4 print:bg-white print:p-0">
      <div className="mx-auto mb-4 flex max-w-3xl items-center justify-between print:hidden">
        <Button asChild variant="ghost" className="min-h-11"><Link to={`/exhibitor-dashboard/participations/${id}/confirmed`}><ArrowLeft className="mr-2 h-4 w-4" />Back</Link></Button>
        <Button className="min-h-11" onClick={() => window.print()}><Printer className="mr-2 h-4 w-4" />Print / Save as PDF</Button>
      </div>

      <article className="mx-auto max-w-3xl space-y-6 rounded-xl border bg-white p-6 text-foreground shadow-sm print:max-w-none print:rounded-none print:border-0 print:shadow-none sm:p-8">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b pb-4">
          <PageHeader title="Invoice" description={<>Stall booking — {invoice.exhibition.name}</>} />
          <div className="text-right text-sm">
            <p className="font-mono font-medium">{invoice.invoiceNumber}</p>
            <p className="text-muted-foreground">Issued {day(invoice.issuedAt)}</p>
            <p className="mt-1 inline-block rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize">{invoice.status.replace(/_/g, " ")}</p>
          </div>
        </header>

        <section className="grid gap-6 sm:grid-cols-2">
          <Party title="Billed by" party={invoice.seller} />
          <Party title="Billed to" party={invoice.buyer} />
        </section>

        <section className="text-sm text-muted-foreground">
          <p>{formatPlace(invoice.exhibition.venue, invoice.exhibition.city)}</p>
          <p>{day(invoice.exhibition.startDate)}{invoice.exhibition.endDate && invoice.exhibition.endDate !== invoice.exhibition.startDate ? ` – ${day(invoice.exhibition.endDate)}` : ""}</p>
        </section>

        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="py-2 font-medium">Description</th>
              <th className="hidden py-2 text-right font-medium sm:table-cell print:table-cell">Qty</th>
              <th className="hidden py-2 text-right font-medium sm:table-cell print:table-cell">Unit price</th>
              <th className="py-2 pl-3 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((line, index) => (
              <tr key={`${index}-${line.description}`} className="border-b align-top">
                <td className="py-2 pr-2">
                  {line.description}
                  {/* Phones drop the Qty / Unit price columns; show the arithmetic under the description instead. */}
                  <span className="mt-0.5 block text-xs text-muted-foreground sm:hidden print:hidden">{line.quantity} × {money(line.unitPrice)}</span>
                </td>
                <td className="hidden py-2 text-right tabular-nums sm:table-cell print:table-cell">{line.quantity}</td>
                <td className="hidden py-2 text-right tabular-nums sm:table-cell print:table-cell">{money(line.unitPrice)}</td>
                <td className="whitespace-nowrap py-2 pl-3 text-right tabular-nums">{money(line.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <dl className="ml-auto w-full max-w-xs space-y-1.5 text-sm">
          <div className="flex justify-between"><dt className="text-muted-foreground">Subtotal</dt><dd className="tabular-nums">{money(invoice.subtotal)}</dd></div>
          {invoice.platformFee && <div className="flex justify-between"><dt className="text-muted-foreground">Platform fee{invoice.platformFee.paidBy === "organizer" ? " (paid by organizer)" : ""}</dt><dd className="tabular-nums">{money(invoice.platformFee.amount)}</dd></div>}
          {invoice.processingFee ? <div className="flex justify-between"><dt className="text-muted-foreground">Payment processing fee</dt><dd className="tabular-nums">{money(invoice.processingFee)}</dd></div> : null}
          {invoice.tax && <div className="flex justify-between"><dt className="text-muted-foreground">Tax{invoice.tax.percent !== null ? ` (${invoice.tax.percent}%)` : ""}</dt><dd className="tabular-nums">{money(invoice.tax.amount)}</dd></div>}
          {invoice.discount > 0 && <div className="flex justify-between"><dt className="text-muted-foreground">Discount</dt><dd className="tabular-nums">−{money(invoice.discount)}</dd></div>}
          <div className="flex justify-between border-t pt-2 text-base font-semibold"><dt>Total</dt><dd className="tabular-nums">{money(invoice.total)} {invoice.currency}</dd></div>
          {invoice.refunded > 0 && <div className="flex justify-between text-muted-foreground"><dt>Refunded</dt><dd className="tabular-nums">−{money(invoice.refunded)}</dd></div>}
        </dl>

        <footer className="border-t pt-4 text-xs text-muted-foreground">
          This is a computer-generated document for payment received through ExhibitTix. Reference {invoice.invoiceNumber}.
        </footer>
      </article>
    </div>
  );
}
