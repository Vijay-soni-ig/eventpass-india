import { AttendeesRunningOut } from "@/components/organizer/plan/AttendeesRunningOut";
import { StackTable } from "@/components/ui/stack-table";
import { Fragment, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { Eye, EyeOff, Plus, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { StatusBadge } from "@/components/ui/status-badge";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { toast } from "sonner";
import { useCreateTicketType, useUpdateTicketType, useDeleteTicketType } from "@/hooks/exhibitor/useExhibitions";
import { useOrganizerTicketTypes } from "@/hooks/organizer/useOrganizerTicketTypes";
import type { EventWorkspaceContext } from "@/components/organizer/exhibitions/EventWorkspaceLayout";
import type { TicketType } from "@/types/exhibitor";
import { SALE_STATUS, type OrganizerTicketTypeRow } from "@/lib/ticketTypeList";
import { TicketDaysField } from "@/components/organizer/exhibitions/TicketDaysField";
import { EMPTY_TICKET_FORM, readTicketForm, type TicketFormValues } from "@/lib/exhibitionTicketForm";
import { describeSaleWindow, isoToLocalInput } from "@/lib/eventTicketForm";
import { formatCurrency } from "@/lib/utils";
import EventCheckoutQuestions from "@/components/events/EventCheckoutQuestions";
import { BusySaleCard } from "@/components/organizer/BusySaleCard";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import EventPromoCodes from "@/components/events/EventPromoCodes";
import EventGroupDiscounts from "@/components/events/EventGroupDiscounts";
import { SaleAlertsWaitingNotice } from "@/components/organizer/SaleAlertsWaitingNotice";

const money = (amount: number) => formatCurrency(Math.round(amount * 100) / 100);

export default function Tickets() {
  const { exhibition, canManageTickets } = useOutletContext<EventWorkspaceContext>();
  const { user } = useAuth();
  const confirm = useConfirm();
  // Sold counts include older bookings and orders through the event checkout.
  const { data: salesData, isLoading: salesLoading, isError: salesError, refetch: refetchSales } = useOrganizerTicketTypes();
  const salesByType = new Map((salesData?.ticketTypes ?? []).map((row) => [row.key, row]));
  const showRevenue = !!salesData?.showRevenue;
  const createTicketType = useCreateTicketType(exhibition.id);
  const updateTicketType = useUpdateTicketType(exhibition.id);
  const deleteTicketType = useDeleteTicketType(exhibition.id);

  const [newTicket, setNewTicket] = useState<TicketFormValues>(EMPTY_TICKET_FORM);
  const [addOpen, setAddOpen] = useState(false);
  const [editingTicketId, setEditingTicketId] = useState<string | null>(null);
  const [editTicket, setEditTicket] = useState<TicketFormValues>(EMPTY_TICKET_FORM);

  const ticketTypes = exhibition.ticketTypes ?? [];
  // A one-day exhibition has nothing to choose.
  const severalDays = Boolean(exhibition.startDate && exhibition.endDate && exhibition.endDate.slice(0, 10) > exhibition.startDate.slice(0, 10));
  const salesOf = (ticket: TicketType): OrganizerTicketTypeRow | undefined => salesByType.get(`exhibition:${ticket.id}`);

  const handleAddTicketType = (event: React.FormEvent) => {
    event.preventDefault();
    const read = readTicketForm(newTicket);
    if ("error" in read) {
      toast.error(read.error);
      return;
    }
    createTicketType.mutate(
      { ...read.payload, visible: true },
      {
        onSuccess: () => {
          toast.success(`${read.payload.name} added`);
          setNewTicket(EMPTY_TICKET_FORM);
          setAddOpen(false);
        },
        onError: (err) => toast.error(err instanceof Error ? err.message : "Couldn't add the ticket type"),
      }
    );
  };

  const handleDeleteTicketType = async (ticket: TicketType) => {
    const ok = await confirm({
      title: `Delete ${ticket.name}?`,
      description: "Visitors can no longer pick it. This can't be undone.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    deleteTicketType.mutate(ticket.id, {
      onSuccess: () => toast.success(`${ticket.name} deleted`),
      onError: (err) => toast.error(err instanceof Error ? err.message : "Couldn't delete the ticket type"),
    });
  };

  const toggleVisible = (ticket: TicketType) => {
    updateTicketType.mutate(
      { id: ticket.id, visible: !ticket.visible },
      {
        onSuccess: () => toast.success(ticket.visible ? `${ticket.name} is hidden and no longer on sale` : `${ticket.name} is back on sale`),
        onError: (err) => toast.error(err instanceof Error ? err.message : "Couldn't change the ticket type"),
      }
    );
  };

  const startEditTicketType = (ticket: TicketType) => {
    setEditingTicketId(ticket.id);
    setEditTicket({
      name: ticket.name,
      price: String(Number(ticket.price)),
      quantity: String(ticket.quantity),
      tax: String(Number(ticket.taxPercent)),
      description: ticket.description ?? "",
      allDays: Boolean(ticket.allDays),
      saleStartsAt: isoToLocalInput(ticket.saleStartsAt),
      saleEndsAt: isoToLocalInput(ticket.saleEndsAt),
    });
  };

  const handleSaveTicketType = (ticket: TicketType) => {
    const read = readTicketForm(editTicket, salesOf(ticket)?.sold ?? 0);
    if ("error" in read) {
      toast.error(read.error);
      return;
    }
    updateTicketType.mutate(
      { id: ticket.id, ...read.payload },
      {
        onSuccess: () => {
          toast.success(`${read.payload.name} updated`);
          setEditingTicketId(null);
        },
        onError: (err) => toast.error(err instanceof Error ? err.message : "Couldn't update the ticket type"),
      }
    );
  };

  const editActions = (ticket: TicketType) => (
    <>
      <Button size="sm" onClick={() => handleSaveTicketType(ticket)} disabled={updateTicketType.isPending}>
        {updateTicketType.isPending ? "Saving..." : "Save"}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setEditingTicketId(null)}>
        Cancel
      </Button>
    </>
  );

  // The first ticket type is the only thing to do here, so its form is open; later the list comes first.
  const showAddForm = canManageTickets && (addOpen || ticketTypes.length === 0);

  const columns = canManageTickets ? 6 + (showRevenue ? 1 : 0) : 5 + (showRevenue ? 1 : 0);

  return (
    <div className="space-y-4">
      {canManageTickets && exhibition.status !== "completed" && exhibition.status !== "cancelled" && <AttendeesRunningOut organizerId={exhibition.organizerId} eventId={exhibition.eventId ?? undefined} />}
      {exhibition.eventId && <SaleAlertsWaitingNotice eventId={exhibition.eventId} enabled={canManageTickets} />}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Ticket types</h2>
          <p className="text-sm text-muted-foreground">What visitors can choose when they book.</p>
        </div>
        {canManageTickets && !showAddForm && <Button type="button" onClick={() => setAddOpen(true)}><Plus className="h-4 w-4" aria-hidden="true" />Add ticket type</Button>}
      </div>
      {showAddForm && (
        <form onSubmit={handleAddTicketType} className="bg-card border border-border rounded-xl p-5" aria-label="Add a ticket type">
          <h3 className="mb-4 font-semibold">New ticket type</h3>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 items-end">
            <div className="space-y-1.5 col-span-2">
              <Label htmlFor="new-ticket-name" className="text-xs">Ticket name</Label>
              <Input id="new-ticket-name" autoFocus={addOpen} placeholder="e.g. VIP Pass" value={newTicket.name} onChange={(e) => setNewTicket({ ...newTicket, name: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-ticket-price" className="text-xs">Price (₹)</Label>
              <Input id="new-ticket-price" type="number" min={0} step="0.01" placeholder="0 = free" value={newTicket.price} onChange={(e) => setNewTicket({ ...newTicket, price: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-ticket-quantity" className="text-xs">Quantity</Label>
              <Input id="new-ticket-quantity" type="number" min={1} step={1} placeholder="e.g. 100" value={newTicket.quantity} onChange={(e) => setNewTicket({ ...newTicket, quantity: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-ticket-tax" className="text-xs">Tax (%)</Label>
              <Input id="new-ticket-tax" type="number" min={0} max={100} step="0.01" value={newTicket.tax} onChange={(e) => setNewTicket({ ...newTicket, tax: e.target.value })} />
            </div>
          </div>
          <SaleDetailsFields idPrefix="new-ticket" severalDays={severalDays} values={newTicket} onChange={setNewTicket} />
          <div className="mt-4 flex gap-2">
            <Button type="submit" className="max-sm:flex-1" disabled={createTicketType.isPending}>
              {createTicketType.isPending ? "Adding..." : "Add ticket type"}
            </Button>
            {ticketTypes.length > 0 && <Button type="button" variant="ghost" onClick={() => { setAddOpen(false); setNewTicket(EMPTY_TICKET_FORM); }}>Cancel</Button>}
          </div>
        </form>
      )}

      {salesError && (
        <div role="alert" className="flex flex-col gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
          <p>Sales couldn't be loaded, so sold counts are missing. You can still add and edit ticket types.</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void refetchSales()}>
            Retry sales data
          </Button>
        </div>
      )}

      <div className="bg-card border border-border rounded-xl overflow-hidden overflow-x-auto">
        <StackTable className="w-full">
          <thead className="bg-secondary/50">
            <tr>
              <th className="text-left p-4 text-sm font-medium">Ticket type</th>
              <th className="text-left p-4 text-sm font-medium">Price</th>
              <th className="text-left p-4 text-sm font-medium">Sold</th>
              <th className="text-left p-4 text-sm font-medium">Status</th>
              <th className="text-left p-4 text-sm font-medium">Tax</th>
              {showRevenue && <th className="text-left p-4 text-sm font-medium">Revenue</th>}
              {canManageTickets && <th className="p-4"><span className="sr-only">Actions</span></th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {ticketTypes.map((ticket) => {
              const sales = salesOf(ticket);
              if (editingTicketId === ticket.id) {
                return (
                  <Fragment key={ticket.id}>
                  <tr className="bg-secondary/20">
                    <td className="p-2">
                      <Input aria-label="Ticket name" value={editTicket.name} onChange={(e) => setEditTicket({ ...editTicket, name: e.target.value })} />
                    </td>
                    <td className="p-2">
                      <Input aria-label="Price (₹)" type="number" min={0} step="0.01" value={editTicket.price} onChange={(e) => setEditTicket({ ...editTicket, price: e.target.value })} />
                    </td>
                    <td className="p-2" colSpan={2}>
                      <Input aria-label="Quantity" type="number" min={Math.max(1, sales?.sold ?? 0)} step={1} placeholder="Quantity" value={editTicket.quantity} onChange={(e) => setEditTicket({ ...editTicket, quantity: e.target.value })} />
                      {!!sales?.sold && <p className="mt-1 text-xs text-muted-foreground">{sales.sold} already sold</p>}
                    </td>
                    <td className="p-2">
                      <Input aria-label="Tax (%)" type="number" min={0} max={100} step="0.01" value={editTicket.tax} onChange={(e) => setEditTicket({ ...editTicket, tax: e.target.value })} />
                    </td>
                    {showRevenue && <td className="p-2 max-md:!hidden" />}
                    {/* On a phone the row stacks, so Save sits after the last field instead (below). */}
                    <td className="p-2 text-right whitespace-nowrap max-md:!hidden">{editActions(ticket)}</td>
                  </tr>
                  <tr className="bg-secondary/20">
                    <td className="p-2 pt-0" colSpan={columns}>
                      <SaleDetailsFields idPrefix="edit-ticket" severalDays={severalDays} sold={sales?.sold} values={editTicket} onChange={setEditTicket} />
                      <div className="mt-3 flex gap-2 md:hidden">{editActions(ticket)}</div>
                    </td>
                  </tr>
                  </Fragment>
                );
              }
              const status = sales ? SALE_STATUS[sales.status] : null;
              const percent = sales && ticket.quantity > 0 ? Math.min(100, (sales.sold / ticket.quantity) * 100) : 0;
              const hasSales = (sales?.sold ?? 0) > 0 || (sales?.held ?? 0) > 0;
              return (
                <tr key={ticket.id} className="hover:bg-secondary/30">
                  <td className="p-4 font-medium">
                    {ticket.name}
                    {severalDays && <p className="mt-0.5 text-xs font-normal text-muted-foreground">{ticket.allDays ? "All days" : "One day"}</p>}
                    {ticket.description && <p className="mt-0.5 max-w-xs text-xs font-normal text-muted-foreground line-clamp-2">{ticket.description}</p>}
                    {(ticket.saleStartsAt || ticket.saleEndsAt) && <p className="mt-0.5 text-xs font-normal text-muted-foreground">{describeSaleWindow(ticket.saleStartsAt, ticket.saleEndsAt)}</p>}
                  </td>
                  <td className="p-4">{Number(ticket.price) === 0 ? "Free" : money(Number(ticket.price))}</td>
                  <td className="p-4">
                    {salesError ? (
                      <span className="text-sm text-muted-foreground">Unavailable</span>
                    ) : salesLoading ? (
                      <span className="text-sm text-muted-foreground">Loading…</span>
                    ) : !sales ? (
                      <span className="text-sm text-muted-foreground">—</span>
                    ) : (
                      <div className="space-y-1">
                        <div className="flex items-center gap-3">
                          <span className="tabular-nums">{sales.sold} / {ticket.quantity}</span>
                          <Progress aria-label={`${ticket.name}: ${Math.round(percent)}% sold`} value={percent} className="w-20 h-2" />
                        </div>
                        {sales.held > 0 && <p className="text-xs text-muted-foreground">{sales.held} in checkout now</p>}
                      </div>
                    )}
                  </td>
                  <td className="p-4">
                    {status ? <StatusBadge status={status.badge} label={ticket.visible ? status.label : "Hidden"} /> : !ticket.visible ? <StatusBadge status="inactive" label="Hidden" /> : null}
                  </td>
                  <td className="p-4">{Number(ticket.taxPercent)}%</td>
                  {showRevenue && <td className="p-4 tabular-nums">{sales?.revenue == null ? "—" : money(sales.revenue)}</td>}
                  {canManageTickets && (
                    <td className="p-4 text-right whitespace-nowrap">
                      <Button variant="ghost" size="icon" aria-label={`Edit ${ticket.name}`} onClick={() => startEditTicketType(ticket)}>
                        <Pencil className="w-4 h-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={ticket.visible ? `Hide ${ticket.name}` : `Show ${ticket.name}`}
                        title={ticket.visible ? "Hide: stop selling without deleting" : "Show: put back on sale"}
                        onClick={() => toggleVisible(ticket)}
                        disabled={updateTicketType.isPending}
                      >
                        {ticket.visible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Delete ${ticket.name}`}
                        title={hasSales ? "It has sales, so it can't be deleted. Hide it instead." : undefined}
                        disabled={hasSales || deleteTicketType.isPending}
                        onClick={() => void handleDeleteTicketType(ticket)}
                      >
                        <Trash2 className="w-4 h-4 text-destructive" />
                      </Button>
                    </td>
                  )}
                </tr>
              );
            })}
            {ticketTypes.length === 0 && (
              <tr>
                <td colSpan={columns} className="p-6 text-center text-muted-foreground">
                  {canManageTickets ? "No ticket types yet. Add one so visitors can book." : "No ticket types yet."}
                </td>
              </tr>
            )}
          </tbody>
        </StackTable>
      </div>
      {canManageTickets && ticketTypes.length > 0 && (
        <p className="text-xs text-muted-foreground">Hide a ticket type to stop selling it without losing its sales. A ticket type with sales can't be deleted.</p>
      )}
      {exhibition.eventId && ticketTypes.length > 0 && <EventCheckoutQuestions eventId={exhibition.eventId} canEdit={canManageTickets} />}
      {canManageTickets && exhibition.eventId && <EventPromoCodes eventId={exhibition.eventId} canEdit={canManageTickets} />}
      {canManageTickets && exhibition.eventId && <EventGroupDiscounts eventId={exhibition.eventId} canEdit={canManageTickets} />}
      {canManageTickets && exhibition.eventId && ticketTypes.length > 0 && <BusySaleCard eventId={exhibition.eventId} canEdit={hasOrganizerPermission(user?.roles, "event:update")} />}
    </div>
  );
}

/** The optional part of a ticket type: what visitors read about it, and when it is on sale. */
function SaleDetailsFields({ idPrefix, severalDays, sold, values, onChange }: { idPrefix: string; severalDays: boolean; sold?: number; values: TicketFormValues; onChange: (values: TicketFormValues) => void }) {
  return (
    <div className="mt-3 grid grid-cols-1 md:grid-cols-4 gap-3">
      {severalDays && (
        <div className="md:col-span-4 md:max-w-xs">
          <TicketDaysField id={`${idPrefix}-days`} labelClassName="text-xs" allDays={Boolean(values.allDays)} onChange={(allDays) => onChange({ ...values, allDays })} />
          {Boolean(sold) && <p className="mt-1 text-xs text-muted-foreground">Tickets already sold stay as they were bought.</p>}
        </div>
      )}
      <div className="space-y-1.5 md:col-span-2">
        <Label htmlFor={`${idPrefix}-description`} className="text-xs">Description (optional)</Label>
        <Input id={`${idPrefix}-description`} maxLength={2000} placeholder="e.g. Entry with lunch" value={values.description} onChange={(e) => onChange({ ...values, description: e.target.value })} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-sale-starts`} className="text-xs">Sales start (optional)</Label>
        <Input id={`${idPrefix}-sale-starts`} type="datetime-local" value={values.saleStartsAt} onChange={(e) => onChange({ ...values, saleStartsAt: e.target.value })} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-sale-ends`} className="text-xs">Sales end (optional)</Label>
        <Input id={`${idPrefix}-sale-ends`} type="datetime-local" value={values.saleEndsAt} onChange={(e) => onChange({ ...values, saleEndsAt: e.target.value })} />
      </div>
    </div>
  );
}
