import { MapPin, Milestone, Radio, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ScheduleEntry } from "@/lib/scheduleTimeline";
import type { StageProgramme } from "@/lib/stageSchedule";

/** A full day would push what is on now, and the buttons, off a phone's screen. */
const LATER_SHOWN = 2;

const times = (entry: ScheduleEntry) => [entry.startTime, entry.endTime].filter(Boolean).join(" – ");
const dayLabel = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

function Entry({ entry, day }: { entry: ScheduleEntry; day?: string | null }) {
  return (
    <div className="min-w-0">
      <p className="font-medium text-foreground">{entry.title}</p>
      <p className="text-sm text-muted-foreground">
        {[day ? dayLabel(day) : null, times(entry), entry.speakers?.map((speaker) => speaker.name).join(", ")].filter(Boolean).join(" · ")}
      </p>
    </div>
  );
}

/** What is on at a stage of the hall map: now, next and later that day, with the way there. */
export function StageCard({ name, programme, here, onHere, onDirections, onClose }: {
  name: string;
  programme: StageProgramme;
  /** The visitor said they are at this stage. */
  here: boolean;
  onHere: () => void;
  onDirections: () => void;
  onClose: (byKeyboard: boolean) => void;
}) {
  const { now, next, later, nextDay } = programme;
  return (
    <>
      <div className="flex items-start justify-between">
        <h4 className="min-w-0 font-semibold text-foreground">{name}</h4>
        <Button type="button" size="icon" variant="ghost" className="-mr-2 -mt-2 shrink-0" aria-label="Close stage details" onClick={(e) => onClose(e.detail === 0)}>
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
      <div className="mt-2 space-y-3">
        {now.length > 0 && (
          <div className="space-y-1">
            <p className="flex items-center gap-1 text-xs font-medium text-primary">
              <Radio className="h-3.5 w-3.5" aria-hidden="true" />
              Happening now
            </p>
            {now.map((entry) => <Entry key={entry.id} entry={entry} />)}
          </div>
        )}
        {next && (
          <div className="space-y-1">
            <p className="text-xs font-medium text-foreground">Up next</p>
            <Entry entry={next} day={nextDay} />
          </div>
        )}
        {later.length > 0 && (
          <div className="space-y-1">
            <p className="text-xs font-medium text-muted-foreground">{nextDay ? "Later that day" : "Later today"}</p>
            {later.slice(0, LATER_SHOWN).map((entry) => <Entry key={entry.id} entry={entry} />)}
            {later.length > LATER_SHOWN && <p className="text-sm text-muted-foreground">and {later.length - LATER_SHOWN} more in the schedule.</p>}
          </div>
        )}
        {now.length === 0 && !next && <p className="text-sm text-muted-foreground">Nothing more is planned on this stage.</p>}
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <Button type="button" className="gap-2 px-2" onClick={onDirections}>
          <Milestone className="h-4 w-4" aria-hidden="true" />
          Directions
        </Button>
        <Button type="button" variant="outline" className="gap-2 px-2" aria-pressed={here} onClick={onHere}>
          <MapPin className="h-4 w-4" aria-hidden="true" />
          {here ? "You are here" : "I am here"}
        </Button>
      </div>
    </>
  );
}
