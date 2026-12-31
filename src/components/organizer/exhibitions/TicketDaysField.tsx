import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/** One day or all days: how many days of the exhibition a ticket gets its holder in. */
export function TicketDaysField({ id, allDays, onChange, labelClassName }: { id: string; allDays: boolean; onChange: (allDays: boolean) => void; labelClassName?: string }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className={labelClassName}>Valid for</Label>
      <Select value={allDays ? "all" : "one"} onValueChange={(value) => onChange(value === "all")}>
        <SelectTrigger id={id} aria-describedby={`${id}-help`}><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="one">One day</SelectItem>
          <SelectItem value="all">All days</SelectItem>
        </SelectContent>
      </Select>
      <p id={`${id}-help`} className="text-xs text-muted-foreground">{allDays ? "One ticket gets the visitor in once each day." : "The visitor picks a day and comes on one day."}</p>
    </div>
  );
}
