import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, QrCode } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { api } from "@/lib/apiClient";
import { isForToday, sortMyTickets, todayInIndia, type EventTicketRow } from "@/lib/myTickets";
import { formatPlace } from "@/lib/place";

/**
 * For someone who already holds a ticket: their next event, one tap from its QR code. It draws nothing for everyone
 * else, and nothing while loading or on an error, so the home page never waits for it.
 */
export function NextTicketCard() {
  const { user } = useAuth();
  const { data } = useQuery({
    // The same answer as My tickets.
    queryKey: ["event-tickets", "mine"],
    queryFn: () => api.get<{ tickets: EventTicketRow[] }>("/api/event-tickets/mine"),
    enabled: !!user,
    retry: false,
  });
  if (!user || !data) return null;
  const today = todayInIndia();
  const ticket = sortMyTickets(data.tickets, today).find((t) => t.bucket === "upcoming" && (t.status === "active" || (t.status === "used" && isForToday(t, today))));
  if (!ticket) return null;

  const day = isForToday(ticket, today)
    ? "Today"
    : ticket.date
      ? new Date(`${ticket.date}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })
      : "Date to be announced";

  return (
    <section aria-label="Your next event" className="container mx-auto px-4 pt-5">
      <Link
        to={ticket.href}
        className="flex items-center gap-4 rounded-xl border border-primary/30 bg-primary/5 p-4 transition-colors duration-fast ease-standard hover:border-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <QrCode className="h-6 w-6" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-medium text-muted-foreground">Your next event</span>
          <span className="block truncate font-semibold">{ticket.title}</span>
          <span className="block truncate text-sm text-muted-foreground">{[day, formatPlace(ticket.venue, ticket.city)].filter(Boolean).join(" · ")}</span>
        </span>
        <span className="hidden shrink-0 text-sm font-medium text-primary sm:block">Open ticket</span>
        <ChevronRight className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
      </Link>
    </section>
  );
}
