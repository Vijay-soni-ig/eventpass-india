import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { useWorkingEvent } from "@/hooks/organizer/useWorkingEvent";

/** Chooses the event a counter or a door is working for. */
export function WorkingEventSelect({ working, title, none }: {
  working: ReturnType<typeof useWorkingEvent>;
  /** The name of the open event, for one that isn't in the list. */
  title?: string;
  /** Said when there is no event to choose. */
  none: string;
}) {
  const { events, eventId, choose, isLoading, isError, refetch } = working;
  if (isError && !eventId) {
    return <p role="alert" className="text-sm text-destructive">Could not load your events. <Button variant="link" className="h-auto p-0" onClick={() => void refetch()}>Try again</Button></p>;
  }
  if (!isLoading && events.length === 0 && !eventId) return <p className="text-sm text-muted-foreground">{none}</p>;
  const listed = events.some((event) => event.id === eventId);
  return (
    <div className="grid gap-1.5">
      <label htmlFor="working-event" className="text-sm font-medium">Event</label>
      <Select value={eventId} onValueChange={choose}>
        <SelectTrigger id="working-event" className="h-11 w-full sm:max-w-xl md:h-10"><SelectValue placeholder={isLoading ? "Loading events..." : "Select an event"} /></SelectTrigger>
        <SelectContent>
          {eventId && !listed && <SelectItem value={eventId}>{title ?? "This event"}</SelectItem>}
          {events.map((event) => <SelectItem key={event.id} value={event.id}>{event.title}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}
