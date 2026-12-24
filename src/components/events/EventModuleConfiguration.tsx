import { useConfirm } from "@/components/ui/confirm-dialog";
import { useMemo, useState } from "react";
import { AlertCircle, Check, ChevronsUpDown, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { useEvent, useEventModules, useSetEventModule, type EventModule } from "@/hooks/useEvents";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";

const MODULES: Array<{ value: EventModule; label: string; description: string }> = [
  { value: "REGISTRATION", label: "Registration", description: "Attendee registration and approval." },
  { value: "TICKETING", label: "Ticketing", description: "Ticket types, sales, orders and tickets." },
  { value: "EXHIBITORS", label: "Exhibitors", description: "Exhibitor participation and exhibitor workflows." },
  { value: "STALL_BOOKING", label: "Stall booking", description: "Stall inventory and booth reservations." },
  { value: "FLOOR_PLAN", label: "Floor plan", description: "Interactive floor plans and stall placement." },
  { value: "CHECK_IN", label: "Check-in", description: "QR ticket validation and event entry." },
  { value: "LEADS", label: "Leads", description: "Lead capture, follow-ups and lead analytics." },
  { value: "SPEAKERS", label: "Speakers", description: "Speaker profiles and public speaker listings." },
  { value: "SPONSORS", label: "Sponsors", description: "Sponsor profiles and public sponsor listings." },
  { value: "PARTNERS", label: "Partners", description: "Partner profiles and public partner listings." },
  { value: "VENDORS", label: "Vendors", description: "Vendor profiles and public vendor listings." },
  { value: "PARTICIPANTS", label: "Participants", description: "General event participants and staff." },
  { value: "ANALYTICS", label: "Analytics", description: "Event performance and reporting." },
  { value: "SESSIONS", label: "Sessions", description: "Agenda and session management." },
  { value: "VOLUNTEERS", label: "Volunteers", description: "Volunteer management." },
  { value: "SEATING", label: "Seating", description: "Seat and seating-plan management." },
];

const STANDALONE_UNSUPPORTED_MODULES = new Set<EventModule>([
  "STALL_BOOKING",
]);

export default function EventModuleConfiguration({ eventId }: { eventId: string }) {
  const { data: event, isLoading: eventLoading, isError: eventError } = useEvent(eventId);
  // Only read modules once the event is known to be active. `!event?.archivedAt` alone is true while the
  // event is still loading, which fired the (409) read for archived events and left a stuck error state.
  const isArchived = Boolean(event?.archivedAt);
  const { data: activeModules = [], isLoading: modulesLoading, isError: modulesError } = useEventModules(eventId, Boolean(event) && !isArchived);
  const { user } = useAuth();
  const canUpdate = hasOrganizerPermission(user?.roles, "event:update");
  const setModule = useSetEventModule();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  // Archived events do not expose the module endpoint (409), so read-only state comes from the event payload.
  const archivedModules = event?.moduleEnablements;
  const enabled = useMemo(() => {
    const modules = isArchived ? (archivedModules ?? []) : activeModules;
    return new Map(modules.map((module) => [module.moduleType as EventModule, module.enabled]));
  }, [isArchived, archivedModules, activeModules]);

  const eventIsStandalone = Boolean(event && !event.exhibition);
  const isLoading = eventLoading || (!isArchived && modulesLoading);
  const isError = eventError || (!isArchived && modulesError);

  const toggle = async (moduleType: EventModule, checked: boolean) => {
    if (!canUpdate || isArchived || (eventIsStandalone && STANDALONE_UNSUPPORTED_MODULES.has(moduleType))) return;
    if (!checked) {
      const label = MODULES.find((item) => item.value === moduleType)?.label ?? moduleType;
      const ok = await confirm({
        title: `Turn off ${label}?`,
        description: "Its pages and actions stop working for this event, including on the public page. What is already saved is kept, and you can turn it on again.",
        confirmLabel: "Turn off",
        destructive: true,
      });
      if (!ok) return;
    }
    setModule.mutate({ eventId, moduleType, enabled: checked }, {
      onSuccess: () => toast.success(`${MODULES.find((item) => item.value === moduleType)?.label ?? moduleType} turned ${checked ? "on" : "off"}`),
      onError: (error) => toast.error(error instanceof Error ? error.message : "Could not update this feature"),
    });
  };

  if (isLoading) return <div className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" />Loading features...</div>;
  if (isError || !event) return <div className="rounded-xl border border-destructive/30 bg-card p-6 text-sm text-destructive"><AlertCircle className="mr-2 inline h-4 w-4" />Could not load event features. Refresh and try again.</div>;

  const enabledModules = MODULES.filter((module) => enabled.get(module.value) === true);
  const locked = !canUpdate || isArchived;

  return <section className="rounded-xl border border-border bg-card p-6 space-y-3">
    <div>
      <h2 className="text-lg font-semibold">Event features</h2>
      <p className="text-sm text-muted-foreground">Pick only what this event needs. Changes save as soon as you make them.</p>
      {isArchived && <p className="mt-2 text-sm text-warning-ink">This event is archived. Restore it before changing features.</p>}
      {!canUpdate && !isArchived && <p className="mt-2 text-sm text-warning-ink">You have view-only access to this event. Feature changes require event update permission.</p>}
    </div>

    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" role="combobox" aria-expanded={open} aria-label="Add a feature" disabled={locked} className="w-full justify-between font-normal text-muted-foreground">
          <span>Search and add features</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
        <Command>
          <CommandInput placeholder="Search features" aria-label="Search features" />
          <CommandList className="max-h-72">
            <CommandEmpty>No feature matches.</CommandEmpty>
            <CommandGroup>
              {MODULES.map((module) => {
                const unsupported = eventIsStandalone && STANDALONE_UNSUPPORTED_MODULES.has(module.value);
                const isEnabled = enabled.get(module.value) === true;
                return <CommandItem key={module.value} value={`${module.label} ${module.description}`} disabled={unsupported || (setModule.isPending && setModule.variables?.moduleType === module.value)} onSelect={() => { setOpen(!isEnabled); void toggle(module.value, !isEnabled); }}>
                  <Check className={cn("mr-2 h-4 w-4 shrink-0", isEnabled ? "opacity-100" : "opacity-0")} aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{module.label}</span>
                    <span className="block truncate text-xs opacity-70">{unsupported ? "Unavailable: needs an Exhibition event and its stall inventory." : module.description}</span>
                  </span>
                </CommandItem>;
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>

    <ul className="flex flex-wrap gap-2" aria-label="Features turned on">
      {enabledModules.length === 0 && <li className="text-sm text-muted-foreground">No features turned on yet.</li>}
      {enabledModules.map((module) => {
        const busy = setModule.isPending && setModule.variables?.moduleType === module.value;
        return <li key={module.value} className="inline-flex items-center gap-1 rounded-full border bg-secondary py-1 pl-3 pr-1 text-sm">
          {module.label}
          <button type="button" disabled={locked || busy} onClick={() => void toggle(module.value, false)} aria-label={`Remove ${module.label}`} className="inline-flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground hover:bg-background hover:text-foreground disabled:pointer-events-none disabled:opacity-50">
            {busy ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <X className="h-3 w-3" aria-hidden="true" />}
          </button>
        </li>;
      })}
    </ul>
  </section>;
}
