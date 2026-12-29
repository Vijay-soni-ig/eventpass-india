import { CalendarPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { downloadEventIcs, googleCalendarUrl, type CalendarEventInput } from "@/lib/calendar";

/** One "Add to calendar" button; which calendar is asked only once it is pressed. Nothing for an event without a date. */
export function AddToCalendarMenu({ event, className }: { event: CalendarEventInput; className?: string }) {
  if (!event.startDate) return null;
  const googleUrl = googleCalendarUrl(event);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" className={className}><CalendarPlus className="mr-2 h-4 w-4" aria-hidden="true" />Add to calendar</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {googleUrl && <DropdownMenuItem asChild><a href={googleUrl} target="_blank" rel="noopener noreferrer">Google Calendar</a></DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => downloadEventIcs(event)}>Apple, Outlook or other</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
