import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import { quickFilterChip } from "@/lib/quickFilterChip";
import { cn } from "@/lib/utils";

interface ChoiceProps {
  title: string;
  value: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  onChange: (value: string) => void;
  /** Text boxes and lists that belong to this question. */
  children?: ReactNode;
}

/** One question of the filter panel: a heading and its answers as chips. Everything is one tap and can be seen at once. */
export function FilterChoice({ title, value, options, onChange, children }: ChoiceProps) {
  return (
    <section role="group" aria-label={title}>
      <h3 className="font-semibold">{title}</h3>
      {options.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-2">
          {options.map((option) => (
            <button key={option.value} type="button" aria-pressed={value === option.value} className={quickFilterChip(value === option.value)} onClick={() => onChange(option.value)}>
              {option.label}
            </button>
          ))}
        </div>
      )}
      {children && <div className="mt-2.5">{children}</div>}
    </section>
  );
}

export function FilterDates({ dateFrom, dateTo, onChange }: { dateFrom: string; dateTo: string; onChange: (range: { dateFrom: string; dateTo: string }) => void }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <div className="space-y-1.5">
        <Label htmlFor="panel-date-from" className="text-xs text-muted-foreground">From</Label>
        <Input id="panel-date-from" type="date" value={dateFrom} onChange={(e) => onChange({ dateFrom: e.target.value, dateTo })} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="panel-date-to" className="text-xs text-muted-foreground">To</Label>
        <Input id="panel-date-to" type="date" min={dateFrom || undefined} value={dateTo} onChange={(e) => onChange({ dateFrom, dateTo: e.target.value })} />
      </div>
    </div>
  );
}

interface EventFilterPanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What the button at the bottom says, for example "Show 49 events". */
  doneLabel: string;
  onClear?: () => void;
  children: ReactNode;
}

/** Every filter in one place: from the right on a computer, from the bottom on a phone. Choices apply at once; the button only closes it. */
export function EventFilterPanel({ open, onOpenChange, doneLabel, onClear, children }: EventFilterPanelProps) {
  const phone = useIsMobile();
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side={phone ? "bottom" : "right"} className={cn("flex flex-col gap-0 p-0", phone ? "max-h-[88dvh] rounded-t-3xl" : "w-full sm:max-w-md")}>
        <div className="px-5 pb-3 pt-5">
          <SheetTitle className="font-display text-xl font-semibold">Filters</SheetTitle>
          <SheetDescription className="sr-only">Choices change the list straight away.</SheetDescription>
        </div>
        <div className="flex-1 space-y-6 overflow-y-auto px-5 pb-6 pt-2">{children}</div>
        <div className="flex gap-3 border-t border-border p-4">
          {onClear && <Button type="button" variant="outline" className="h-11" onClick={onClear}>Clear</Button>}
          <Button type="button" className="h-11 flex-1" onClick={() => onOpenChange(false)}>{doneLabel}</Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
