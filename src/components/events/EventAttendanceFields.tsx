import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ATTENDANCE_OPTIONS, type AttendanceMode } from "@/lib/attendanceMode";
import { useOrganizerEventFormats } from "@/hooks/platform/usePlatformAdmin";

interface EventAttendanceFieldsProps {
  attendanceMode: AttendanceMode;
  onAttendanceModeChange: (value: AttendanceMode) => void;
  /** Where ticket holders join an online or hybrid event. */
  onlineJoinUrl: string;
  onOnlineJoinUrlChange: (value: string) => void;
  /** Id of the chosen format, "" for none. */
  formatId: string;
  onFormatIdChange: (value: string) => void;
  /** The event's current format. One an admin has since archived stays listed, so it can be kept or removed. */
  existingFormat?: { id: string; name: string } | null;
}

/** "Where it happens" and "Format" on the Create and Edit event forms. The Format field shows only once the platform has formats. */
export function EventAttendanceFields({ attendanceMode, onAttendanceModeChange, onlineJoinUrl, onOnlineJoinUrlChange, formatId, onFormatIdChange, existingFormat }: EventAttendanceFieldsProps) {
  const { data: active = [] } = useOrganizerEventFormats();
  const formats = [...active, ...(existingFormat && !active.some((format) => format.id === existingFormat.id) ? [existingFormat] : [])];

  return (
    <div className="grid gap-6 md:col-span-2 md:grid-cols-2">
      <div className="space-y-2">
        <Label htmlFor="event-attendance">Where it happens</Label>
        <Select value={attendanceMode} onValueChange={(value) => onAttendanceModeChange(value as AttendanceMode)}>
          <SelectTrigger id="event-attendance"><SelectValue /></SelectTrigger>
          <SelectContent>{ATTENDANCE_OPTIONS.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      {attendanceMode !== "IN_PERSON" && (
        <div className="space-y-2 md:col-span-2">
          <Label htmlFor="event-join-url">Link to join online</Label>
          <Input id="event-join-url" type="url" inputMode="url" maxLength={500} placeholder="https://meet.example.com/your-session" value={onlineJoinUrl} onChange={(e) => onOnlineJoinUrlChange(e.target.value)} />
          <p className="text-xs text-muted-foreground">Only people holding a ticket see this link, on their ticket. It is never shown on the public event page. You can add it later.</p>
        </div>
      )}
      {formats.length > 0 && (
        <div className="space-y-2">
          <Label htmlFor="event-format">Format</Label>
          <Select value={formatId || "none"} onValueChange={(value) => onFormatIdChange(value === "none" ? "" : value)}>
            <SelectTrigger id="event-format"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="none">No format</SelectItem>{formats.map((format) => <SelectItem key={format.id} value={format.id}>{format.name}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      )}
    </div>
  );
}
