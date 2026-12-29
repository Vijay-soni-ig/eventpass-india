import { useState } from "react";
import { useOutletContext, Link, Navigate } from "react-router-dom";
import { Store, Ticket, Users, CreditCard, Target, QrCode } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatCard } from "@/components/ui/stat-card";
import { useOrganizerTicketTypes } from "@/hooks/organizer/useOrganizerTicketTypes";
import { formatCurrency } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import ShareEventLinks from "@/components/organizer/ShareEventLinks";
import SocialShareKit from "@/components/organizer/SocialShareKit";
import { PublishChecklist } from "@/components/organizer/PublishChecklist";
import { getExhibitionChecklist } from "@/lib/publishChecklist";
import { useCanTakePaidOrders } from "@/hooks/useCanTakePaidOrders";
import type { EventWorkspaceContext } from "@/components/organizer/exhibitions/EventWorkspaceLayout";

/**
 * An exhibition that has an event has one overview: the event's (status, sales, sharing, pause / cancel /
 * archive). Anything that still opens this address lands there. Only an exhibition with no event keeps this page.
 */
export default function Overview() {
  const { exhibition } = useOutletContext<EventWorkspaceContext>();
  if (exhibition.eventId) return <Navigate to={`/organizer/events/${exhibition.eventId}`} replace />;
  return <ExhibitionOnlyOverview />;
}

function ExhibitionOnlyOverview() {
  const { exhibition, canManageStalls, canManageTickets, canViewBookings, canEdit, justPublished, clearJustPublished } = useOutletContext<EventWorkspaceContext>();
  const [shareOpen, setShareOpen] = useState(false);
  const [postOpen, setPostOpen] = useState(false);
  const { user } = useAuth();
  const canViewLeads = hasOrganizerPermission(user?.roles, "lead:view");
  const canViewPayments = hasOrganizerPermission(user?.roles, "payment:view");
  const canUseScanner = hasOrganizerPermission(user?.roles, "scanner:use");

  // Sold and revenue count tickets bought through the event checkout as well as older bookings, less refunds: the
  // same figures as the Tickets tab and the organizer's Tickets list. Revenue needs payment access.
  const { data: sales, isLoading: salesLoading, isError: salesError } = useOrganizerTicketTypes();
  const rows = (sales?.ticketTypes ?? []).filter((row) => row.exhibitionId === exhibition.id);
  const ticketsSold = rows.reduce((sum, row) => sum + row.sold, 0);
  const revenue = sales?.showRevenue ? rows.reduce((sum, row) => sum + (row.revenue ?? 0), 0) : null;

  const stalls = exhibition.stalls ?? [];
  const ticketTypes = exhibition.ticketTypes ?? [];
  const canTakePaidOrders = useCanTakePaidOrders(exhibition.organizerId, exhibition.status === "draft" && ticketTypes.some((ticket) => Number(ticket.price) > 0));
  const stallsOccupied = stalls.filter((s) => s.status === "sold").length;

  const links = [
    { label: "Stalls", to: `/organizer/stalls?exhibitionId=${exhibition.id}`, icon: Store, show: canManageStalls },
    { label: "Tickets", to: `/organizer/tickets?exhibitionId=${exhibition.id}`, icon: Ticket, show: canManageTickets },
    { label: "Visitors", to: `/organizer/visitors?exhibitionId=${exhibition.id}`, icon: Users, show: canViewBookings },
    { label: "Leads", to: `/organizer/leads?exhibitionId=${exhibition.id}`, icon: Target, show: canViewLeads },
    { label: "Payments", to: "/organizer/payments", icon: CreditCard, show: canViewPayments },
    { label: "Check-in", to: "/organizer/checkin", icon: QrCode, show: canUseScanner },
  ].filter((l) => l.show);

  return (
    <div className="space-y-6">
      {exhibition.status === "draft" && <PublishChecklist noun="exhibition" items={getExhibitionChecklist(exhibition, canTakePaidOrders)} canEdit={canEdit} />}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {canViewBookings ? (
          <>
            <StatCard
              title="Ticket revenue"
              value={salesLoading ? "…" : salesError ? "—" : revenue === null ? "—" : formatCurrency(Math.round(revenue))}
              change={salesError ? "Couldn't load" : revenue === null && !salesLoading ? "Needs payment access" : undefined}
            />
            <StatCard title="Tickets sold" value={salesLoading ? "…" : salesError ? "—" : `${ticketsSold}`} change={salesError ? "Couldn't load" : undefined} />
          </>
        ) : (
          <>
            <StatCard title="Ticket revenue" value="—" change="No permission" />
            <StatCard title="Tickets sold" value="—" change="No permission" />
          </>
        )}
        <StatCard title="Stalls booked" value={`${stallsOccupied} / ${stalls.length}`} />
        <StatCard title="Ticket types" value={ticketTypes.length} />
      </div>

      {exhibition.eventId && exhibition.status === "live" && (
        <div className="flex flex-wrap justify-end gap-2">
          {exhibition.visibility === "public" && <Button variant="outline" onClick={() => setPostOpen(true)}>Make a social post</Button>}
          {exhibition.visibility === "public" && <SocialShareKit open={postOpen} onOpenChange={setPostOpen} event={{ id: exhibition.eventId, title: exhibition.name, description: exhibition.description, startDate: exhibition.startDate, endDate: exhibition.endDate, venue: exhibition.venue, city: exhibition.city, coverImageUrl: exhibition.coverImageUrl, category: exhibition.category }} />}
          <ShareEventLinks
            eventId={exhibition.eventId}
            exhibitionId={exhibition.id}
            title={exhibition.name}
            open={shareOpen || justPublished}
            onOpenChange={(next) => { setShareOpen(next); if (!next) clearJustPublished(); }}
            justPublished={justPublished}
          />
        </div>
      )}

      {links.length > 0 && (
        <div className="bg-card border border-border rounded-xl p-4">
          <h3 className="text-sm font-medium text-muted-foreground mb-3">Manage this exhibition</h3>
          <div className="flex flex-wrap gap-2">
            {links.map((link) => (
              <Link
                key={link.label}
                to={link.to}
                className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-border text-sm hover:bg-muted transition-colors"
              >
                <link.icon className="w-4 h-4 text-muted-foreground" />
                {link.label}
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
