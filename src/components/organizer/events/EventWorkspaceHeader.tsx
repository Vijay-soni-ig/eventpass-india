import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Calendar, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DashboardBreadcrumb } from "@/components/dashboard/DashboardBreadcrumb";
import { PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/ui/status-badge";
import { EVENT_TYPE_LABELS } from "@/lib/eventLabels";
import { formatEventRange } from "@/lib/eventKpis";
import { formatPlace } from "@/lib/place";
import type { EventRecord, EventStatus } from "@/hooks/useEvents";

export interface EventWorkspaceHeaderProps {
  /** The event's name: the page's one H1, on every screen of the workspace. */
  title: string;
  /** Status and type badges, shown on the line under the title. */
  badges?: ReactNode;
  /** "Venue, City"; shown with a pin icon. */
  place?: string | null;
  /** "11 Nov 2026 - 13 Nov 2026"; shown with a calendar icon. */
  dates?: string | null;
  /** Where the back arrow and the first breadcrumb go. */
  backTo: string;
  backLabel: string;
  /** Breadcrumb ancestors, then the current page. The overview passes just the event name as `page`. */
  crumbs: { items: { label: string; to: string }[]; page: string };
  /** Page-level actions (share, publish, edit...). */
  actions?: ReactNode;
}

/**
 * The one header for every screen inside an event or exhibition workspace (overview, details, floor plan,
 * tickets, participants, settings...). Breadcrumb, back arrow, name, status, place, dates and actions look the
 * same whichever screen you are on; each screen only adds its own content below the tab bar.
 */
export function EventWorkspaceHeader({ title, badges, place, dates, backTo, backLabel, crumbs, actions }: EventWorkspaceHeaderProps) {
  return (
    <div className="space-y-3">
      {/* On phones the back arrow and the tab bar already say where you are. */}
      <div className="hidden sm:block"><DashboardBreadcrumb items={crumbs.items} page={crumbs.page} /></div>
      <PageHeader
        leading={
          <Button variant="ghost" size="icon" className="shrink-0" asChild>
            <Link to={backTo} aria-label={backLabel}>
              <ArrowLeft className="h-5 w-5" />
            </Link>
          </Button>
        }
        title={title}
        description={
          badges || place || dates ? (
            <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {badges && <span className="flex flex-wrap items-center gap-2">{badges}</span>}
              {place && (
                <span className="hidden items-center gap-1 sm:inline-flex">
                  <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                  {place}
                </span>
              )}
              {dates && (
                <span className="inline-flex items-center gap-1">
                  <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                  {dates}
                </span>
              )}
            </span>
          ) : undefined
        }
        // One row that scrolls sideways on phones, instead of three rows of buttons above the tabs.
        actions={actions ? <div className="flex w-full gap-2 overflow-x-auto pb-1 [&>*]:shrink-0 sm:contents">{actions}</div> : undefined}
      />
    </div>
  );
}

const STATUS_BADGE: Record<EventStatus, { status: string; label: string }> = {
  DRAFT: { status: "draft", label: "Draft" },
  PUBLISHED: { status: "live", label: "Published" },
  PAUSED: { status: "paused", label: "Paused" },
  COMPLETED: { status: "completed", label: "Completed" },
  CANCELLED: { status: "cancelled", label: "Cancelled" },
};

/** The header for a screen of an event's own workspace (/organizer/events/:id/...), built from the event. */
export function EventPageHeader({ event, section, actions }: { event: EventRecord; section?: string; actions?: ReactNode }) {
  const hub = `/organizer/events/${event.id}`;
  return (
    <EventWorkspaceHeader
      title={event.title}
      badges={
        <>
          <Badge variant="secondary">{EVENT_TYPE_LABELS[event.eventType] ?? event.eventType}</Badge>
          <StatusBadge status={STATUS_BADGE[event.status]?.status ?? "inactive"} label={STATUS_BADGE[event.status]?.label ?? event.status} />
          {event.archivedAt && <Badge variant="destructive">Archived</Badge>}
        </>
      }
      place={[event.venue, event.city].filter(Boolean).length ? formatPlace(event.venue, event.city) : null}
      dates={formatEventRange(event.startDate, event.endDate)}
      backTo={section ? hub : "/organizer/events"}
      backLabel={section ? "Back to event overview" : "Back to events"}
      crumbs={section ? { items: [{ label: "Events", to: "/organizer/events" }, { label: event.title, to: hub }], page: section } : { items: [{ label: "Events", to: "/organizer/events" }], page: event.title }}
      actions={actions}
    />
  );
}
