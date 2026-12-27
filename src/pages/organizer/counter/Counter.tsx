import { useState } from "react";
import { Info, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { LoadingState } from "@/components/ui/loading-state";
import { PageHeader } from "@/components/ui/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import CounterBook from "@/components/organizer/counter/CounterBook";
import SaleForm from "@/components/organizer/counter/SaleForm";
import { WorkingEventSelect } from "@/components/organizer/WorkingEventSelect";
import { useWorkingEvent } from "@/hooks/organizer/useWorkingEvent";
import { useCounter } from "@/hooks/organizer/useCounterSales";
import { ApiError } from "@/lib/apiClient";

/** Selling tickets for cash at the counter, giving guest tickets, and the book of both. */
export default function OrganizerCounter() {
  const working = useWorkingEvent("TICKETING");
  const { eventId } = working;
  const { setup, seats, ticketTypes, layout, hallChanged, offline } = useCounter(eventId);
  const [tab, setTab] = useState<"sell" | "book">("sell");
  const data = setup.data;
  const sells = data?.access.sell ?? true;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Sell at the counter" description="Sell a ticket for cash or UPI, or give one to a guest. The ticket is ready at once, and the seat is gone everywhere." />
      <WorkingEventSelect working={working} title={data?.event.title} none="You have no published events with ticketing switched on. Publish an event to sell its tickets here." />
      {!eventId ? null : setup.isLoading ? <LoadingState label="Loading the event..." /> : !data ? (
        <ErrorState title={setup.error instanceof ApiError && setup.error.status === 404 ? "You can't sell tickets for this event" : "Couldn't load this event"} description={setup.error instanceof ApiError && setup.error.status === 404 ? "Choose another event, or ask the owner to let you sell at the counter." : undefined} onRetry={() => void setup.refetch()} />
      ) : (
        <Tabs value={sells ? tab : "book"} onValueChange={(value) => setTab(value as "sell" | "book")}>
          {sells && <TabsList className="grid w-full grid-cols-2 sm:max-w-sm"><TabsTrigger value="sell">Sell or give</TabsTrigger><TabsTrigger value="book">Sales so far</TabsTrigger></TabsList>}
          {/* Kept on the page while the book is open, so a half-filled sale isn't lost. */}
          <TabsContent value="sell" forceMount className="mt-5 space-y-4 data-[state=inactive]:hidden">
            {hallChanged && <p role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">Seats were added to or removed from this hall.<Button size="sm" variant="outline" onClick={() => void setup.refetch()}>Load the new hall</Button></p>}
            {offline && <p role="status" className="flex items-center gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm"><WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />Not connected, so the hall may be out of date. A seat that is already sold is still refused when you sell it.</p>}
            {data.closed ? (
              <p role="status" className="flex items-start gap-2 rounded-lg border p-4 text-sm"><Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{data.closed.message}</p>
            ) : ticketTypes.length === 0 ? (
              <p className="rounded-lg border p-4 text-sm">This event has no tickets yet. Add a ticket on the event's Tickets tab first.</p>
            ) : (
              <SaleForm key={eventId} event={data.event} types={ticketTypes} seats={seats} layout={layout} />
            )}
          </TabsContent>
          <TabsContent value="book" className="mt-5"><CounterBook key={eventId} eventId={eventId} timezone={data.event.timezone} /></TabsContent>
        </Tabs>
      )}
    </div>
  );
}
